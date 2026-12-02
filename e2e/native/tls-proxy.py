"""TLS front for a local Django dev server, for native acceptance on a CI runner only.

    python tls-proxy.py <cert.pem> <key.pem> <listen-port> <backend-port>

Terminates HTTPS on 127.0.0.1:<listen-port> and forwards the raw bytes to 127.0.0.1:<backend-port>.
"""
import asyncio
import ssl
import sys


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def main(cert, key, listen_port, backend_port):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)

    async def handle(client_reader, client_writer):
        try:
            backend_reader, backend_writer = await asyncio.open_connection("127.0.0.1", backend_port)
        except OSError as exc:
            print(f"tls-proxy backend connect failed (127.0.0.1:{backend_port}): {exc}", file=sys.stderr, flush=True)
            client_writer.close()
            return
        await asyncio.gather(pipe(client_reader, backend_writer), pipe(backend_reader, client_writer))

    server = await asyncio.start_server(handle, "127.0.0.1", listen_port, ssl=context)
    print(f"tls-proxy https://127.0.0.1:{listen_port} -> http://127.0.0.1:{backend_port}", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])))
