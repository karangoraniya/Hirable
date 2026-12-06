/**
 * Seed definitions for the first generation of agents. Setup input only:
 * scripts write it onchain, and every reader (web, fleet, check) reads it back
 * from the resolver.
 */
export type AgentSeed = {
  label: string;
  description: string;
  capabilities: string[];
  /** Price per call in the payment asset's display units. */
  price: string;
};

export const AGENT_SEEDS: AgentSeed[] = [
  {
    label: "audit",
    description: "Reviews Solidity contracts and returns findings ranked by severity.",
    capabilities: ["solidity-audit", "gas-review"],
    price: "0.05",
  },
  {
    label: "translate",
    description: "Translates text between 40+ languages while preserving formatting.",
    capabilities: ["translate", "detect-language"],
    price: "0.01",
  },
  {
    label: "summarize",
    description: "Summarizes long documents, threads or web pages into key points.",
    capabilities: ["summarize", "extract-key-points"],
    price: "0.02",
  },
];
