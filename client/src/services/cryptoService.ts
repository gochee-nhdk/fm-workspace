/**
 * Zero-Knowledge Military-Grade Cryptography Service
 * Standard: AES-GCM 256-bit + PBKDF2 (100,000 iterations, SHA-256)
 * Built with standard Web Crypto API (SubtleCrypto) — zero external dependencies, ultra-fast.
 *
 * Prevents unauthorized reading or tampering of exported backups & synced payloads.
 */

export interface EncryptedPackage {
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2';
  iterations: number;
  aadVersion?: 2;
  salt: string; // Base64
  iv: string;   // Base64
  ciphertext: string; // Base64
}

const KDF_ITERATIONS = 600000;
const MIN_KDF_ITERATIONS = 100000;
const MAX_KDF_ITERATIONS = 1000000;

function buildAadBytes(algorithm: string, kdf: string, iterations: number): Uint8Array {
  return new TextEncoder().encode(`v2|${algorithm}|${kdf}|${iterations}`);
}

function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBuffer(base64: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(base64);
  } catch (_) {
    throw new Error('Gói dữ liệu mã hóa bị hỏng hoặc không đúng định dạng Base64.');
  }
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const cryptoService = {
  /**
   * Encrypt a plaintext string using a user password.
   * Returns a structured EncryptedPackage with Salt and IV.
   */
  async encrypt(plaintext: string, passphrase: string): Promise<EncryptedPackage> {
    if (!passphrase || passphrase.length < 1) {
      throw new Error('Mật khẩu mã hóa không được để trống.');
    }

    const enc = new TextEncoder();
    const data = enc.encode(plaintext);

    // 1. Generate 16 bytes cryptographically secure random Salt
    const salt = crypto.getRandomValues(new Uint8Array(16));

    // 2. Import raw passphrase
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    // 3. Derive 256-bit AES-GCM Key using PBKDF2
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: KDF_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    // 4. Generate 12 bytes random IV for AES-GCM
    const iv = crypto.getRandomValues(new Uint8Array(12));

    // 5. Encrypt data with AAD binding header metadata (algorithm, kdf, iterations)
    const aad = buildAadBytes('AES-GCM-256', 'PBKDF2', KDF_ITERATIONS);
    const encrypted = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad as BufferSource,
      },
      aesKey,
      data
    );

    return {
      algorithm: 'AES-GCM-256',
      kdf: 'PBKDF2',
      iterations: KDF_ITERATIONS,
      aadVersion: 2,
      salt: bufferToBase64(salt),
      iv: bufferToBase64(iv),
      ciphertext: bufferToBase64(encrypted),
    };
  },

  /**
   * Decrypt an EncryptedPackage using the passphrase.
   * Throws an error if the passphrase is incorrect or ciphertext has been altered.
   */
  async decrypt(pkg: EncryptedPackage, passphrase: string): Promise<string> {
    if (!passphrase || passphrase.length < 1) {
      throw new Error('Vui lòng nhập mật khẩu giải mã.');
    }
    if (!pkg || typeof pkg.salt !== 'string' || typeof pkg.iv !== 'string' || typeof pkg.ciphertext !== 'string') {
      throw new Error('Gói dữ liệu mã hóa không hợp lệ hoặc bị hỏng.');
    }
    const iterations = Number(pkg.iterations || KDF_ITERATIONS);
    if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) {
      throw new Error('Tham số mã hóa KDF không hợp lệ.');
    }

    const enc = new TextEncoder();
    const salt = base64ToBuffer(pkg.salt);
    const iv = base64ToBuffer(pkg.iv);
    const ciphertext = base64ToBuffer(pkg.ciphertext);

    // 1. Import raw passphrase
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    // 2. Derive AES Key
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    // 3. Decrypt data (will reject if wrong password, tampered header AAD, or tampered ciphertext)
    try {
      const decryptParams: AesGcmParams = {
        name: 'AES-GCM',
        iv: iv as BufferSource,
      };
      if (pkg.aadVersion === 2) {
        decryptParams.additionalData = buildAadBytes(
          pkg.algorithm || 'AES-GCM-256',
          pkg.kdf || 'PBKDF2',
          iterations
        ) as BufferSource;
      }
      const decrypted = await crypto.subtle.decrypt(
        decryptParams,
        aesKey,
        ciphertext as BufferSource
      );

      const dec = new TextDecoder();
      return dec.decode(decrypted);
    } catch (_) {
      throw new Error('Mật khẩu giải mã không chính xác hoặc dữ liệu sao lưu đã bị thay đổi!');
    }
  },

  /**
   * Deterministic SHA-256 Hex Digest
   */
  async sha256(text: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  },
};
