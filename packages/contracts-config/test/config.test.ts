import { describe, expect, it } from "vitest";
import { ConfigError, loadReadConfig, loadWriteConfig } from "../src/index.ts";

const read = {
  CHAIN_ID: "11155111",
  RPC_URL: "https://rpc.example",
  EXPLORER_URL: "https://sepolia.etherscan.io/",
  ENS_UNIVERSAL_RESOLVER: "0xeeeeeeee14d718c2b47d9923deab1335e144eeee",
  ERC8004_IDENTITY_REGISTRY: "0x8004a818bfb912233c491871b3d84c89a494bd9e",
  ERC8004_CHAIN_ID: "11155111",
  ROOT_NAME: "Hirable.ETH",
};

describe("config", () => {
  it("parses, checksums and normalizes", () => {
    const c = loadReadConfig(read);
    expect(c.chainId).toBe(11155111);
    expect(c.ens.universalResolver).toBe("0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe");
    expect(c.rootName).toBe("hirable.eth");
    expect(c.explorerUrl).toBe("https://sepolia.etherscan.io");
  });
  it("lists every bad or missing variable", () => {
    try {
      loadReadConfig({ ...read, RPC_URL: "nope", ENS_UNIVERSAL_RESOLVER: undefined });
      throw new Error("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as ConfigError).issues.join()).toMatch(/RPC_URL/);
      expect((e as ConfigError).issues.join()).toMatch(/ENS_UNIVERSAL_RESOLVER/);
    }
  });
  it("never echoes secret values in errors", () => {
    const secret = "0xnot-a-real-key-but-should-not-leak";
    try {
      loadWriteConfig({ ...read, OPERATOR_PRIVATE_KEY: secret });
    } catch (e) {
      expect((e as Error).message).toMatch(/OPERATOR_PRIVATE_KEY/);
      expect((e as Error).message).not.toContain(secret);
    }
  });
});
