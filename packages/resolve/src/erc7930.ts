/**
 * ERC-7930 Interoperable Addresses, version 1 (binary form).
 *
 *   version(2) | chainType(2) | chainRefLen(1) | chainRef(n) | addrLen(1) | addr(m)
 *
 * chainType 0x0000 = EIP-155: chainRef is the chain id, big-endian and minimal;
 * the address is 20 bytes, or 0 bytes for a chain-only identifier (ENSIP-31
 * native asset).
 */
import { bytesToHex, getAddress, hexToBytes, isHex, type Address, type Hex } from "viem";

export const ERC7930_VERSION = 1;
export const CHAIN_TYPE_EIP155 = 0x0000;

export type InteropAddress = {
  /** Lowercase 0x-hex of exactly this entry's bytes. */
  hex: Hex;
  chainType: number;
  /** Raw chain reference bytes. */
  chainRef: Hex;
  /** Decoded chain id for EIP-155 entries with a non-empty reference, else null. */
  chainId: number | null;
  /** Raw target address bytes ("0x" when the entry is chain-only). */
  addressBytes: Hex;
  /** Checksummed EVM address for EIP-155 entries with a 20-byte target, else null. */
  address: Address | null;
};

export class Erc7930Error extends Error {
  override name = "Erc7930Error";
}

function minimalBigEndian(n: bigint): Uint8Array {
  if (n <= 0n) throw new Erc7930Error(`chain id must be positive, got ${n}`);
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  return Uint8Array.from(out);
}

/** Encode an EVM chain (and optionally an address on it) as an ERC-7930 v1 address. */
export function encodeEvmInteropAddress(chainId: number | bigint, address?: Address | null): Hex {
  const ref = minimalBigEndian(BigInt(chainId));
  const addr = address ? hexToBytes(getAddress(address)) : new Uint8Array();
  const out = new Uint8Array(2 + 2 + 1 + ref.length + 1 + addr.length);
  let o = 0;
  out[o++] = 0x00;
  out[o++] = ERC7930_VERSION;
  out[o++] = 0x00;
  out[o++] = CHAIN_TYPE_EIP155;
  out[o++] = ref.length;
  out.set(ref, o);
  o += ref.length;
  out[o++] = addr.length;
  out.set(addr, o);
  return bytesToHex(out);
}

/** Decode one entry at `offset`; returns the entry and the offset after it. */
function decodeAt(bytes: Uint8Array, offset: number): { entry: InteropAddress; next: number } {
  const need = (n: number, what: string) => {
    if (offset + n > bytes.length) throw new Erc7930Error(`truncated ${what} at byte ${offset}`);
  };
  const start = offset;
  need(5, "header");
  const version = (bytes[offset]! << 8) | bytes[offset + 1]!;
  if (version !== ERC7930_VERSION) throw new Erc7930Error(`unsupported version ${version} at byte ${start}`);
  const chainType = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
  const refLen = bytes[offset + 4]!;
  offset += 5;
  need(refLen, "chain reference");
  const ref = bytes.slice(offset, offset + refLen);
  offset += refLen;
  need(1, "address length");
  const addrLen = bytes[offset]!;
  offset += 1;
  need(addrLen, "address");
  const addr = bytes.slice(offset, offset + addrLen);
  offset += addrLen;

  let chainId: number | null = null;
  let address: Address | null = null;
  if (chainType === CHAIN_TYPE_EIP155) {
    if (refLen > 0) {
      if (ref[0] === 0) throw new Erc7930Error(`non-minimal EIP-155 chain reference at byte ${start}`);
      let n = 0n;
      for (const b of ref) n = (n << 8n) | BigInt(b);
      if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Erc7930Error(`chain id too large at byte ${start}`);
      chainId = Number(n);
    }
    if (addrLen === 20) address = getAddress(bytesToHex(addr));
    else if (addrLen !== 0) throw new Erc7930Error(`EIP-155 address must be 0 or 20 bytes, got ${addrLen}`);
  }
  return {
    entry: {
      hex: bytesToHex(bytes.slice(start, offset)),
      chainType,
      chainRef: bytesToHex(ref),
      chainId,
      addressBytes: bytesToHex(addr),
      address,
    },
    next: offset,
  };
}

function toBytes(input: Hex | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (!isHex(input, { strict: true })) throw new Erc7930Error("not hex");
  return hexToBytes(input);
}

/** Decode exactly one ERC-7930 address; trailing bytes are an error. */
export function decodeInteropAddress(input: Hex | Uint8Array): InteropAddress {
  const bytes = toBytes(input);
  const { entry, next } = decodeAt(bytes, 0);
  if (next !== bytes.length) throw new Erc7930Error(`${bytes.length - next} trailing bytes`);
  return entry;
}

/** Decode back-to-back ERC-7930 addresses (ENSIP-31 record format). Throws on any malformed entry. */
export function decodeInteropAddressList(input: Hex | Uint8Array): InteropAddress[] {
  const bytes = toBytes(input);
  const out: InteropAddress[] = [];
  let o = 0;
  while (o < bytes.length) {
    const { entry, next } = decodeAt(bytes, o);
    out.push(entry);
    o = next;
  }
  return out;
}
