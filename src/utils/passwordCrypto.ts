import { AdminCredential } from '../types';

const PBKDF2_ITERATIONS = 100_000;
const KEY_LENGTH_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = new ArrayBuffer(saltBytes.byteLength);
  new Uint8Array(saltBuffer).set(saltBytes);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    KEY_LENGTH_BITS
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export async function verifyPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  if (!password || !saltHex || !expectedHashHex) return false;
  const computed = await hashPassword(password, saltHex);
  return constantTimeEqualHex(computed.toLowerCase(), expectedHashHex.trim().toLowerCase());
}

export function getEnvAdminCredential(): AdminCredential | null {
  const salt = (import.meta.env.VITE_ADMIN_PASSCODE_SALT || '').trim();
  const hash = (import.meta.env.VITE_ADMIN_PASSCODE_HASH || '').trim();
  if (!salt || !hash) return null;
  return { salt, hash, updatedAt: 'env' };
}

export function getEnvExecutiveCredential(): AdminCredential | null {
  const salt = (import.meta.env.VITE_EXECUTIVE_PASSCODE_SALT || '').trim();
  const hash = (import.meta.env.VITE_EXECUTIVE_PASSCODE_HASH || '').trim();
  if (!salt || !hash) return null;
  return { salt, hash, updatedAt: 'env' };
}

const RANDOM_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/**
 * Generates an unambiguous alphanumeric password using rejection sampling over Web Crypto CSPRNG.
 */
export function generateRandomPassword(length = 8): string {
  const alphabetLen = RANDOM_PASSWORD_ALPHABET.length;
  const maxValid = 256 - (256 % alphabetLen);
  let out = '';
  const buf = new Uint8Array(Math.max(16, length * 2));
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < length; i++) {
      if (buf[i] < maxValid) {
        out += RANDOM_PASSWORD_ALPHABET[buf[i] % alphabetLen];
      }
    }
  }
  return out;
}
