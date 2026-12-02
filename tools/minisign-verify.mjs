/**
 * Minimal minisign verification (the format Tauri's updater uses), with Node's own Ed25519 and
 * BLAKE2b-512. Used to check that every updater bundle in a release verifies against the public key
 * compiled into the app (`plugins.updater.pubkey`) before a manifest is trusted.
 *
 * Tauri stores both the public key and each `.sig` as base64 of the minisign text file.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function minisignLines(base64Text) {
  const text = Buffer.from(String(base64Text).trim(), 'base64').toString('utf8');
  return text.split(/\r?\n/).filter((line) => line.length > 0);
}

export function parsePublicKey(tauriPubkey) {
  const lines = minisignLines(tauriPubkey);
  const raw = Buffer.from(lines[1] ?? '', 'base64');
  if (raw.length !== 42 || raw.subarray(0, 2).toString('latin1') !== 'Ed') throw new Error('Not a minisign Ed25519 public key');
  return { keyId: raw.subarray(2, 10), key: createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw.subarray(10)]), format: 'der', type: 'spki' }) };
}

export function parseSignature(tauriSig) {
  const lines = minisignLines(tauriSig);
  const raw = Buffer.from(lines[1] ?? '', 'base64');
  const algorithm = raw.subarray(0, 2).toString('latin1');
  const trusted = lines[2]?.startsWith('trusted comment: ') ? lines[2].slice('trusted comment: '.length) : null;
  const globalSignature = Buffer.from(lines[3] ?? '', 'base64');
  if (raw.length !== 74 || !['Ed', 'ED'].includes(algorithm) || trusted === null || globalSignature.length !== 64) {
    throw new Error('Malformed minisign signature');
  }
  return { algorithm, keyId: raw.subarray(2, 10), signature: raw.subarray(10), trusted, globalSignature };
}

/** True only when the file signature and the trusted-comment signature both verify. */
export function verifyMinisign(fileBytes, tauriSig, tauriPubkey) {
  const pub = parsePublicKey(tauriPubkey);
  const sig = parseSignature(tauriSig);
  if (!sig.keyId.equals(pub.keyId)) return { ok: false, reason: 'signed with a different key' };
  const message = sig.algorithm === 'ED' ? createHash('blake2b512').update(fileBytes).digest() : fileBytes;
  if (!verify(null, message, pub.key, sig.signature)) return { ok: false, reason: 'file signature does not verify' };
  const global = Buffer.concat([sig.signature, Buffer.from(sig.trusted, 'utf8')]);
  if (!verify(null, global, pub.key, sig.globalSignature)) return { ok: false, reason: 'trusted comment signature does not verify' };
  return { ok: true, trusted: sig.trusted };
}
