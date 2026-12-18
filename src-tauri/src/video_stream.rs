use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use tauri::http::{header, Request, Response, StatusCode};

use crate::encryption::{self, BwayHeader};

const CHUNK_SIZE: u64 = 2 * 1024 * 1024; // 2 MB slice buffer

/// Build a response without ever panicking: if the header/status combination
/// is invalid (e.g. non-visible ASCII header values from an attacker-controlled
/// path), degrade to a plain 500 instead of crashing the whole process.
pub(crate) fn safe_response(
    status: u16,
    headers: &[(&str, &str)],
    body: Vec<u8>,
) -> Response<Vec<u8>> {
    let mut builder = Response::builder().status(status);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    builder.body(body).unwrap_or_else(|_| {
        Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .body(b"Response build failed".to_vec())
            .expect("static fallback response must always build")
    })
}

/// Temporary CORS value used until the origin-allowlist hardening lands.
fn cors_origin_for(_request: &Request<Vec<u8>>) -> &'static str {
    "*"
}

pub fn handle_bway_protocol(request: &Request<Vec<u8>>, root: &Path) -> Response<Vec<u8>> {
    handle_bway_protocol_with_key(request, root, encryption::get_or_derive_machine_key)
}

fn handle_bway_protocol_with_key(
    request: &Request<Vec<u8>>,
    root: &Path,
    resolve_key: impl FnOnce() -> Result<[u8; 32], String>,
) -> Response<Vec<u8>> {
    let uri = request.uri();
    let raw_path = uri.path();
    let cors = cors_origin_for(request);

    let file_path = match crate::offline_media::media_path(root, raw_path) {
        Ok(path) => path,
        Err(_) => {
            return safe_response(403, &[], b"Media path unavailable".to_vec());
        }
    };

    let mut file = match File::open(&file_path) {
        Ok(f) => f,
        Err(_) => {
            return safe_response(
                500,
                &[(header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors)],
                b"Could not open media file".to_vec(),
            );
        }
    };

    let path_str = file_path.to_string_lossy().to_lowercase();
    let is_bway = path_str.ends_with(".bway");

    // Handle Encrypted .bway Containers (AES-256-CTR)
    let (total_size, content_type, bway_context) = if is_bway {
        let mut header_buf = [0u8; encryption::HEADER_SIZE];
        if file.read_exact(&mut header_buf).is_err() {
            return safe_response(
                400,
                &[(header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors)],
                b"Invalid .bway container: header truncated".to_vec(),
            );
        }

        let header = match BwayHeader::parse(&header_buf) {
            Ok(h) => h,
            Err(e) => {
                return safe_response(
                    400,
                    &[(header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors)],
                    format!("Header parse error: {e}").into_bytes(),
                );
            }
        };

        let key = match resolve_key() {
            Ok(k) => k,
            Err(e) => {
                return safe_response(
                    403,
                    &[(header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors)],
                    format!("Machine key resolution failed: {e}").into_bytes(),
                );
            }
        };

        (header.original_len, "video/mp4", Some((header, key)))
    } else {
        let size = match file.metadata() {
            Ok(m) => m.len(),
            Err(_) => 0,
        };
        let ctype = if path_str.ends_with(".mp4") {
            "video/mp4"
        } else if path_str.ends_with(".webm") {
            "video/webm"
        } else if path_str.ends_with(".m3u8") {
            "application/vnd.apple.mpegurl"
        } else if path_str.ends_with(".ts") {
            "video/mp2t"
        } else if path_str.ends_with(".mp3") {
            "audio/mpeg"
        } else {
            "application/octet-stream"
        };
        (size, ctype, None)
    };

    // Evaluate HTTP Range Request Header
    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    if let Some(range_val) = range_header {
        if let Some((start, end)) =
            crate::offline_media::byte_range(range_val, total_size, CHUNK_SIZE)
        {
            let length = end - start + 1;

            if let Some((bway_hdr, key)) = &bway_context {
                // On-the-fly AES-256-CTR partial content decryption
                match encryption::read_and_decrypt_range(
                    &mut file,
                    bway_hdr,
                    key,
                    start,
                    length as usize,
                ) {
                    Ok(decrypted_buffer) => {
                        return safe_response(
                            206,
                            &[
                                (header::CONTENT_TYPE.as_str(), content_type),
                                (header::ACCEPT_RANGES.as_str(), "bytes"),
                                (
                                    header::CONTENT_RANGE.as_str(),
                                    &format!("bytes {}-{}/{}", start, end, total_size),
                                ),
                                (header::CONTENT_LENGTH.as_str(), &length.to_string()),
                                (header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors),
                                (
                                    header::ACCESS_CONTROL_EXPOSE_HEADERS.as_str(),
                                    "Content-Range, Content-Length, Accept-Ranges",
                                ),
                            ],
                            decrypted_buffer,
                        );
                    }
                    Err(e) => {
                        return safe_response(
                            502,
                            &[(header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors)],
                            format!("Decryption streaming error: {e}").into_bytes(),
                        );
                    }
                }
            } else if file.seek(SeekFrom::Start(start)).is_ok() {
                // Standard non-encrypted range reading
                let mut buffer = vec![0u8; length as usize];
                if file.read_exact(&mut buffer).is_ok() {
                    return safe_response(
                        206,
                        &[
                            (header::CONTENT_TYPE.as_str(), content_type),
                            (header::ACCEPT_RANGES.as_str(), "bytes"),
                            (
                                header::CONTENT_RANGE.as_str(),
                                &format!("bytes {}-{}/{}", start, end, total_size),
                            ),
                            (header::CONTENT_LENGTH.as_str(), &length.to_string()),
                            (header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors),
                            (
                                header::ACCESS_CONTROL_EXPOSE_HEADERS.as_str(),
                                "Content-Range, Content-Length, Accept-Ranges",
                            ),
                        ],
                        buffer,
                    );
                }
            }
        }
        return safe_response(
            416,
            &[(
                header::CONTENT_RANGE.as_str(),
                &format!("bytes */{total_size}"),
            )],
            Vec::new(),
        );
    }

    // Keep every response within the same memory budget. Browser media
    // clients use byte ranges; a whole-file request cannot allocate gigabytes.
    if total_size > CHUNK_SIZE {
        return safe_response(
            416,
            &[
                (header::ACCEPT_RANGES.as_str(), "bytes"),
                (
                    header::CONTENT_RANGE.as_str(),
                    &format!("bytes */{total_size}"),
                ),
            ],
            b"Use a byte-range request for large media".to_vec(),
        );
    }

    // Small non-range requests return the complete file.
    if let Some((bway_hdr, key)) = &bway_context {
        let read_len = CHUNK_SIZE.min(total_size) as usize;
        let decrypted =
            encryption::read_and_decrypt_range(&mut file, bway_hdr, key, 0, read_len)
                .unwrap_or_default();

        return safe_response(
            200,
            &[
                (header::CONTENT_TYPE.as_str(), content_type),
                (header::ACCEPT_RANGES.as_str(), "bytes"),
                (header::CONTENT_LENGTH.as_str(), &decrypted.len().to_string()),
                (header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors),
            ],
            decrypted,
        );
    }

    let mut buffer = Vec::new();
    let _ = file.read_to_end(&mut buffer);

    safe_response(
        200,
        &[
            (header::CONTENT_TYPE.as_str(), content_type),
            (header::ACCEPT_RANGES.as_str(), "bytes"),
            (header::CONTENT_LENGTH.as_str(), &total_size.to_string()),
            (header::ACCESS_CONTROL_ALLOW_ORIGIN.as_str(), cors),
        ],
        buffer,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use tauri::http::Request;

    #[test]
    fn test_bway_protocol_range_decryption() {
        let key = [73u8; 32];
        let original = b"Sample video plaintext data for HTTP 206 protocol streaming test".to_vec();

        let temp_dir = std::env::temp_dir();
        let bway_path = temp_dir.join(format!("protocol_test_video_{}.bway", std::process::id()));

        let reader = Cursor::new(&original);
        encryption::encrypt_stream_to_file(reader, original.len() as u64, &bway_path, &key)
            .expect("encrypt to bway");

        let path_str = bway_path.to_string_lossy().replace('\\', "/");
        let uri = format!("bway://localhost/{}", path_str);

        // Build simulated Range request: bytes=7-20
        let req = Request::builder()
            .uri(&uri)
            .header("Range", "bytes=7-20")
            .body(Vec::new())
            .unwrap();

        let resp = handle_bway_protocol_with_key(&req, &temp_dir, || Ok(key));
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers()
                .get("content-range")
                .unwrap()
                .to_str()
                .unwrap(),
            format!("bytes 7-20/{}", original.len())
        );

        let body = resp.body();
        assert_eq!(body.len(), 14);
        assert_eq!(body.as_slice(), &original[7..=20]);

        let _ = std::fs::remove_file(bway_path);
    }

    #[test]
    fn safe_response_degrades_on_invalid_headers() {
        // Newline injection into a header value is rejected by the builder;
        // safe_response must return a 500 instead of panicking.
        let resp = safe_response(
            200,
            &[("x-bad-header", "evil\r\nvalue")],
            b"payload".to_vec(),
        );
        assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(resp.body().as_slice(), b"Response build failed");
    }

    #[test]
    fn safe_response_builds_valid_headers() {
        let resp = safe_response(
            206,
            &[("content-range", "bytes 0-1/2"), ("content-length", "2")],
            vec![0u8, 1],
        );
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get("content-range").unwrap().to_str().unwrap(),
            "bytes 0-1/2"
        );
    }

    #[test]
    fn media_path_outside_root_does_not_panic() {
        // Non-canonicalizable paths must produce a clean 403, never a panic.
        let req = Request::builder()
            .uri("bway://localhost/%ZZ/nope.bway")
            .body(Vec::new())
            .unwrap();
        let resp = handle_bway_protocol_with_key(&req, Path::new("/nonexistent-root-dir"), || {
            Ok([0u8; 32])
        });
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    }

}
