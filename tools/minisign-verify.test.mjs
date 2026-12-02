import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { verifyMinisign } from './minisign-verify.mjs';

/** Builds Tauri-style (base64 of minisign text) key and signature with an ephemeral key. */
function fixture(keyIdHex = '0102030405060708') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  const keyId = Buffer.from(keyIdHex, 'hex');
  const pub = Buffer.from(`untrusted comment: test key\n${Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64')}\n`).toString('base64');
  const signFile = (bytes, trusted = 'timestamp:1\tfile:bundle') => {
    const s = sign(null, createHash('blake2b512').update(bytes).digest(), privateKey);
    const g = sign(null, Buffer.concat([s, Buffer.from(trusted)]), privateKey);
    const text = `untrusted comment: sig\n${Buffer.concat([Buffer.from('ED'), keyId, s]).toString('base64')}\ntrusted comment: ${trusted}\n${g.toString('base64')}\n`;
    return Buffer.from(text).toString('base64');
  };
  return { pub, signFile };
}

test('a correctly signed updater bundle verifies', () => {
  const { pub, signFile } = fixture();
  const bundle = Buffer.from('installer bytes');
  assert.equal(verifyMinisign(bundle, signFile(bundle), pub).ok, true);
});

test('a tampered bundle is rejected', () => {
  const { pub, signFile } = fixture();
  const sig = signFile(Buffer.from('installer bytes'));
  assert.deepEqual(verifyMinisign(Buffer.from('installer bytez'), sig, pub), { ok: false, reason: 'file signature does not verify' });
});

test('a signature from another key is rejected', () => {
  const a = fixture('0102030405060708');
  const b = fixture('0807060504030201');
  const bundle = Buffer.from('installer bytes');
  assert.equal(verifyMinisign(bundle, b.signFile(bundle), a.pub).ok, false);
});

test('the app public key parses', async () => {
  const { readFileSync } = await import('node:fs');
  const { parsePublicKey } = await import('./minisign-verify.mjs');
  const pubkey = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).plugins.updater.pubkey;
  assert.equal(parsePublicKey(pubkey).keyId.length, 8);
});
