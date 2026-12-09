'use strict';

const { signEnvelope, verifyEnvelope, generateKeyPair, FORMAT } = require('./signed-feed');

const A = generateKeyPair();
const B = generateKeyPair();
const TRUST_A = { 'key-a': A.publicKey };

describe('signEnvelope / verifyEnvelope', () => {
  test('round trip returns the payload with issuedAt', () => {
    const env = signEnvelope({ type: 'whitelist', entries: [1, 2] }, A.privateKeyPem, 'key-a');
    expect(env.format).toBe(FORMAT);
    const p = verifyEnvelope(env, TRUST_A, { type: 'whitelist' });
    expect(p.entries).toEqual([1, 2]);
    expect(Number.isNaN(Date.parse(p.issuedAt))).toBe(false);
  });

  test('a changed payload fails verification', () => {
    const env = signEnvelope({ type: 'whitelist', entries: ['good'] }, A.privateKeyPem, 'key-a');
    const forged = JSON.parse(Buffer.from(env.payload, 'base64').toString('utf8'));
    forged.entries = ['malware-hash'];
    const tampered = { ...env, payload: Buffer.from(JSON.stringify(forged)).toString('base64') };
    expect(() => verifyEnvelope(tampered, TRUST_A)).toThrow(/Signature verification failed/);
  });

  test('a signature by an untrusted key is rejected, even under a trusted key id', () => {
    const env = signEnvelope({ type: 'whitelist', entries: [] }, B.privateKeyPem, 'key-a');
    expect(() => verifyEnvelope(env, TRUST_A)).toThrow(/Signature verification failed/);
    const env2 = signEnvelope({ type: 'whitelist', entries: [] }, B.privateKeyPem, 'key-b');
    expect(() => verifyEnvelope(env2, TRUST_A)).toThrow(/Untrusted signing key/);
  });

  test('no trusted keys = fail closed', () => {
    const env = signEnvelope({ type: 'whitelist', entries: [] }, A.privateKeyPem, 'key-a');
    expect(() => verifyEnvelope(env, {})).toThrow(/Untrusted signing key/);
  });

  test('unsigned / malformed data is rejected', () => {
    expect(() => verifyEnvelope([{ hash: 'x' }], TRUST_A)).toThrow(/unsigned data is rejected/);
    expect(() => verifyEnvelope(null, TRUST_A)).toThrow();
    expect(() => verifyEnvelope({ format: 'other' }, TRUST_A)).toThrow(/Unsupported envelope format/);
    expect(() => verifyEnvelope({ format: FORMAT, keyId: 'key-a' }, TRUST_A)).toThrow(/Malformed envelope/);
  });

  test('payload type must match when requested', () => {
    const env = signEnvelope({ type: 'release', version: '1.0.0' }, A.privateKeyPem, 'key-a');
    expect(() => verifyEnvelope(env, TRUST_A, { type: 'whitelist' })).toThrow(/Expected a "whitelist" payload/);
  });

  test('signEnvelope requires a type', () => {
    expect(() => signEnvelope({ entries: [] }, A.privateKeyPem, 'key-a')).toThrow(/payload.type/);
  });
});
