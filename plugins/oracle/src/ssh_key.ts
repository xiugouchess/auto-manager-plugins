import { AmError } from '@am/sdk';
import { base64ToBytes, bytesToBase64, utf8ToBytes } from '@am/compat';

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

const ED25519_PKCS8_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

export interface GeneratedSshKeyPair {
  publicKey: string;
  privateKey: string;
}

function decodePemDer(pem: string, expectedLabel: string): Uint8Array {
  const match = new RegExp(
    `-----BEGIN ${expectedLabel}-----([\\s\\S]+?)-----END ${expectedLabel}-----`,
  ).exec(pem.trim());
  if (!match) {
    throw new AmError('SSH_KEY_ERROR', `无法解析生成的 ${expectedLabel} PEM`);
  }
  const b64 = match[1].replace(/\s+/g, '');
  return base64ToBytes(b64);
}

function hasPrefix(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function uint32BE(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function sshString(data: Uint8Array | string): Uint8Array {
  const bytes = typeof data === 'string' ? utf8ToBytes(data) : data;
  return concatBytes(uint32BE(bytes.length), bytes);
}

function wrapBase64(b64: string, width = 70): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\n');
}

/**
 * Convert PKIX public key PEM and PKCS#8 private key PEM for Ed25519 into
 * standard OpenSSH `ssh-ed25519` public key and `OPENSSH PRIVATE KEY` format.
 */
export function convertEd25519PemToOpenSsh(
  publicKeyPem: string,
  privateKeyPem: string,
  comment = 'oracle-auto',
): GeneratedSshKeyPair {
  const pubDer = decodePemDer(publicKeyPem, 'PUBLIC KEY');
  if (pubDer.length !== ED25519_SPKI_PREFIX.length + 32 || !hasPrefix(pubDer, ED25519_SPKI_PREFIX)) {
    throw new AmError('SSH_KEY_ERROR', 'Ed25519 公钥 DER 格式不符合预期');
  }
  const privDer = decodePemDer(privateKeyPem, 'PRIVATE KEY');
  if (privDer.length !== ED25519_PKCS8_PREFIX.length + 32 || !hasPrefix(privDer, ED25519_PKCS8_PREFIX)) {
    throw new AmError('SSH_KEY_ERROR', 'Ed25519 私钥 DER 格式不符合预期');
  }

  const pubRaw = pubDer.slice(ED25519_SPKI_PREFIX.length);
  const seedRaw = privDer.slice(ED25519_PKCS8_PREFIX.length);
  const priv64 = concatBytes(seedRaw, pubRaw);

  const pubBlob = concatBytes(sshString('ssh-ed25519'), sshString(pubRaw));
  const publicKey = `ssh-ed25519 ${bytesToBase64(pubBlob)} ${comment}`.trim();

  const checkBytes = base64ToBytes(am.crypto.randomBytes({ size: 4, encoding: 'base64' }).data);
  const privUnpadded = concatBytes(
    checkBytes,
    checkBytes,
    sshString('ssh-ed25519'),
    sshString(pubRaw),
    sshString(priv64),
    sshString(comment),
  );
  const padLen = (8 - (privUnpadded.length % 8)) % 8;
  const padding = new Uint8Array(padLen);
  for (let i = 0; i < padLen; i += 1) {
    padding[i] = i + 1;
  }
  const privSection = concatBytes(privUnpadded, padding);

  const authMagic = utf8ToBytes('openssh-key-v1\0');
  const fullBlob = concatBytes(
    authMagic,
    sshString('none'),
    sshString('none'),
    sshString(''),
    uint32BE(1),
    sshString(pubBlob),
    sshString(privSection),
  );

  const privateKey = [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    wrapBase64(bytesToBase64(fullBlob), 70),
    '-----END OPENSSH PRIVATE KEY-----',
  ].join('\n');

  return { publicKey, privateKey };
}

export function generateOpenSshEd25519KeyPair(comment = 'oracle-auto'): GeneratedSshKeyPair {
  const pair = am.crypto.generateKeyPair({ algorithm: 'ed25519' });
  return convertEd25519PemToOpenSsh(pair.publicKeyPem, pair.privateKeyPem, comment);
}
