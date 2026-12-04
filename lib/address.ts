/** TRON address checks. Server-side only (uses node:crypto). */
import { createHash } from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function sha256(data: Uint8Array): Buffer {
  return createHash('sha256').update(data).digest();
}

function base58Decode(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  for (const char of text) {
    if (char !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

function base58Encode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let text = '';
  while (value > 0n) {
    text = ALPHABET[Number(value % 58n)] + text;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = `1${text}`;
  }
  return text;
}

/** True for a mainnet TRON address (starts with T) whose checksum is right. */
export function isTronAddress(text: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return false;
  const bytes = base58Decode(text);
  if (!bytes || bytes.length !== 25 || bytes[0] !== 0x41) return false;
  const checksum = sha256(sha256(bytes.slice(0, 21))).subarray(0, 4);
  return checksum.every((byte, i) => byte === bytes[21 + i]);
}

/** Turns the 41-prefixed hex form the API uses for TRX transfers into a T… address. */
export function hexToAddress(hex: string): string {
  if (!/^41[0-9a-fA-F]{40}$/.test(hex)) throw new Error(`Not a TRON hex address: ${hex}`);
  const payload = Uint8Array.from(Buffer.from(hex, 'hex'));
  const checksum = sha256(sha256(payload)).subarray(0, 4);
  return base58Encode(Uint8Array.from([...payload, ...checksum]));
}

/** The reverse of hexToAddress. */
export function addressToHex(address: string): string {
  if (!isTronAddress(address)) throw new Error(`Not a valid TRON address: ${address}`);
  return Buffer.from(base58Decode(address)!.slice(0, 21)).toString('hex');
}

/** Builds a checksummed address from 20 bytes. Used by the offline mock, never for real funds. */
export function addressFromBytes(body: Uint8Array): string {
  if (body.length !== 20) throw new Error('An address body is 20 bytes');
  return hexToAddress(`41${Buffer.from(body).toString('hex')}`);
}
