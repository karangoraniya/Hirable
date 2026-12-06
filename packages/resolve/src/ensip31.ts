/**
 * ENSIP-31: payment preferences. The `payment-preference` data record is zero
 * or more ERC-7930 v1 addresses concatenated. A token entry is chain plus token
 * contract. A native-asset entry is chain-only (empty address). Among entries
 * for the same asset, earlier means preferred. If any entry is malformed, the
 * whole record is ignored.
 */
import { isAddressEqual, type Address, type Hex } from "viem";
import { decodeInteropAddressList, encodeEvmInteropAddress, type InteropAddress } from "./erc7930.ts";

export type PaymentPreference = InteropAddress & { kind: "token" | "native" | "non-evm" };

export type PaymentPreferences =
  | { status: "absent" }
  | { status: "invalid"; raw: Hex; reason: string }
  | { status: "ok"; raw: Hex; entries: PaymentPreference[] };

export function parsePaymentPreference(raw: Hex | null | undefined): PaymentPreferences {
  if (!raw || raw === "0x") return { status: "absent" };
  try {
    const entries = decodeInteropAddressList(raw).map<PaymentPreference>((e) => ({
      ...e,
      kind: e.chainId === null ? "non-evm" : e.address ? "token" : "native",
    }));
    return { status: "ok", raw, entries };
  } catch (err) {
    return { status: "invalid", raw, reason: (err as Error).message };
  }
}

export const encodePaymentPreference = (entries: { chainId: number; asset: Address | null }[]): Hex =>
  `0x${entries.map((e) => encodeEvmInteropAddress(e.chainId, e.asset).slice(2)).join("")}`;

/**
 * Pick where to pay, given the assets the payer can pay with, in the payer's
 * own order. The first listed entry matching any of them wins. Returns null if
 * nothing matches; ENSIP-31 says absence does not mean refusal.
 */
export function selectPaymentOption(
  prefs: PaymentPreferences,
  supported: readonly { chainId: number; asset: Address | null }[],
): PaymentPreference | null {
  if (prefs.status !== "ok") return null;
  for (const e of prefs.entries) {
    if (e.chainId === null) continue;
    const hit = supported.some(
      (s) =>
        s.chainId === e.chainId &&
        (s.asset === null ? e.address === null : e.address !== null && isAddressEqual(s.asset, e.address)),
    );
    if (hit) return e;
  }
  return null;
}
