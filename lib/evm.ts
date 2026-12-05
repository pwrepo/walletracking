/**
 * Address checks for Ethereum and the blockchains that share its address form.
 *
 * An address there is 20 bytes written as 40 hex characters after "0x". The capital letters carry a
 * checksum (EIP-55), so a mistyped character is caught as long as the address is written in mixed case.
 * The checksum uses Keccak-256, which node:crypto does not offer (its "sha3-256" pads differently),
 * so a small one is included here. It is used for checking text only, never for keys or signing.
 */

const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
/** Rotation for the lane at x + 5y. */
const ROTATIONS = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const LANE = (1n << 64n) - 1n;
const RATE_BYTES = 136;

const rotate = (value: bigint, by: number) => (by === 0 ? value : ((value << BigInt(by)) | (value >> BigInt(64 - by))) & LANE);

function permute(state: bigint[]): void {
  for (const constant of ROUND_CONSTANTS) {
    const column = [0, 1, 2, 3, 4].map((x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20]);
    for (let x = 0; x < 5; x += 1) {
      const mix = column[(x + 4) % 5] ^ rotate(column[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) state[x + y] ^= mix;
    }
    const moved = new Array<bigint>(25);
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotate(state[x + 5 * y], ROTATIONS[x + 5 * y]);
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x += 1) state[x + y] = moved[x + y] ^ (~moved[((x + 1) % 5) + y] & LANE & moved[((x + 2) % 5) + y]);
    }
    state[0] ^= constant;
  }
}

/** Keccak-256 of some bytes, as 64 hex characters. */
export function keccak256(data: Uint8Array): string {
  const padded = new Uint8Array(Math.ceil((data.length + 1) / RATE_BYTES) * RATE_BYTES);
  padded.set(data);
  padded[data.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;

  const state = new Array<bigint>(25).fill(0n);
  for (let offset = 0; offset < padded.length; offset += RATE_BYTES) {
    for (let lane = 0; lane < RATE_BYTES / 8; lane += 1) {
      let value = 0n;
      for (let byte = 7; byte >= 0; byte -= 1) value = (value << 8n) | BigInt(padded[offset + lane * 8 + byte]);
      state[lane] ^= value;
    }
    permute(state);
  }

  let hex = '';
  for (let lane = 0; lane < 4; lane += 1) {
    for (let byte = 0; byte < 8; byte += 1) hex += Number((state[lane] >> BigInt(byte * 8)) & 0xffn).toString(16).padStart(2, '0');
  }
  return hex;
}

const SHAPE = /^0x[0-9a-fA-F]{40}$/;

/** Writes an address with its checksum capitals. Returns undefined for text that is not an address. */
export function toChecksumAddress(address: string): string | undefined {
  if (!SHAPE.test(address)) return undefined;
  const body = address.slice(2).toLowerCase();
  const hash = keccak256(new TextEncoder().encode(body));
  return `0x${[...body].map((char, index) => (parseInt(hash[index], 16) >= 8 ? char.toUpperCase() : char)).join('')}`;
}

/** True for an address written in mixed case whose capitals match its checksum. All lower case does not count: it carries no checksum. */
export function isChecksumAddress(address: string): boolean {
  return toChecksumAddress(address) === address;
}

/** True when two addresses are the same, however they are capitalized. */
export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
