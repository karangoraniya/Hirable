import { isAddress, isAddressEqual, type Address } from "viem";
/** Address equality that returns false (instead of throwing) on malformed input. */
export const isAddressEqualSafe = (a: string, b: string) =>
  isAddress(a, { strict: false }) && isAddress(b, { strict: false }) && isAddressEqual(a as Address, b as Address);
