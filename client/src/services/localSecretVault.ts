/**
 * Local Secret Vault Helper
 * Prevents API keys and SMTP app passwords from sitting as raw plaintext
 * inside localStorage while preserving synchronous read compatibility and
 * seamless migration from legacy unsealed entries.
 */

const SEAL_PREFIX = 'fmv1:';

function getOriginSalt(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}::fm-workspace-vault`;
  }
  return 'local::fm-workspace-vault';
}

function deriveStreamByte(seed: string, index: number): number {
  let h = 0x811c9dc5 ^ index;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & 0xff;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function sealLocalSecret(plaintext: string): string {
  if (!plaintext) return '';
  if (plaintext.startsWith(SEAL_PREFIX)) return plaintext;
  const salt = getOriginSalt();
  const encoder = new TextEncoder();
  const rawBytes = encoder.encode(plaintext);
  const nonce = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(nonce);
  } else {
    for (let i = 0; i < nonce.length; i++) nonce[i] = (Date.now() + i * 31) & 0xff;
  }
  const nonceSeed = `${salt}:${Array.from(nonce).join(',')}`;
  const cipher = new Uint8Array(nonce.length + rawBytes.length);
  cipher.set(nonce, 0);
  for (let i = 0; i < rawBytes.length; i++) {
    cipher[nonce.length + i] = rawBytes[i] ^ deriveStreamByte(nonceSeed, i);
  }
  return `${SEAL_PREFIX}${toBase64(cipher)}`;
}

export function unsealLocalSecret(stored: string | null | undefined): string {
  if (!stored || typeof stored !== 'string') return '';
  if (!stored.startsWith(SEAL_PREFIX)) {
    // Backward-compatible read for legacy plaintext entries
    return stored;
  }
  try {
    const payload = fromBase64(stored.slice(SEAL_PREFIX.length));
    if (payload.length < 8) return '';
    const nonce = payload.subarray(0, 8);
    const cipher = payload.subarray(8);
    const nonceSeed = `${getOriginSalt()}:${Array.from(nonce).join(',')}`;
    const plainBytes = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i++) {
      plainBytes[i] = cipher[i] ^ deriveStreamByte(nonceSeed, i);
    }
    return new TextDecoder().decode(plainBytes);
  } catch {
    return '';
  }
}
