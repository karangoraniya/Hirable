/** ENSv2 ABIs (from the deployed Sepolia artifacts, contracts-v2 @07e55a05) and helpers. */
import { encodeAbiParameters, keccak256, parseAbi, stringToBytes, type Address, type Hex, type PublicClient } from "viem";
import { labelhash, namehash } from "viem/ens";

export const erc20Abi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

export const ethRegistrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commitmentAt(bytes32 commitment) view returns (uint64)",
  "function MIN_COMMITMENT_AGE() view returns (uint64)",
  "function MAX_COMMITMENT_AGE() view returns (uint64)",
  "function MIN_REGISTER_DURATION() view returns (uint64)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
]);

/** PermissionedRegistry (ETHRegistry and UserRegistry share it). */
export const registryAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants)",
  "function findOwner(string label) view returns (address)",
  "function findTokenId(string label) view returns (uint256)",
  "function findExpiry(string label) view returns (uint64)",
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
  "function getParent() view returns (address parent, string label)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256 tokenId)",
  "function setSubregistry(uint256 anyId, address registry)",
  "function setResolver(uint256 anyId, address resolver)",
  "function setParent(address parent, string label)",
  "function unregister(uint256 anyId)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
]);

export const permissionedResolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function multicall(bytes[] calls) returns (bytes[] results)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
]);

export const verifiableFactoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address proxy)",
  "function predictProxyAddress(address deployer, uint256 salt) view returns (address proxy)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);

// Registry roles (RegistryRolesLib)
export const ROLE_UNREGISTER = 1n << 12n;
export const ROLE_RENEW = 1n << 16n;
export const ROLE_SET_SUBREGISTRY = 1n << 20n;
export const ROLE_SET_RESOLVER = 1n << 24n;
export const ROLE_CAN_TRANSFER_ADMIN = (1n << 28n) << 128n;
/** Same default ens-cli gives a subname owner. */
export const SUBNAME_OWNER_ROLES =
  ROLE_UNREGISTER | ROLE_RENEW | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER |
  (ROLE_UNREGISTER << 128n) | (ROLE_RENEW << 128n) | (ROLE_SET_SUBREGISTRY << 128n) | (ROLE_SET_RESOLVER << 128n) |
  ROLE_CAN_TRANSFER_ADMIN;
/** Every role and admin role (one bit per nybble); EAC's ALL_ROLES. */
export const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);

// Resolver roles (PermissionedResolverLib)
export const ROLE_SET_TEXT = 1n << 4n;

/** Salts. UserRegistry matches ens-cli's convention; resolvers are per name. */
export const userRegistrySalt = (name: string) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(stringToBytes("UserRegistry")), namehash(name), 0n])));
export const nameResolverSalt = (name: string) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(stringToBytes("HirableResolver")), namehash(name), 0n])));

export const labelId = (label: string) => BigInt(labelhash(label));
export const isZero = (a: Address) => /^0x0{40}$/i.test(a);

export async function predictProxy(client: PublicClient, factory: Address, deployer: Address, salt: bigint): Promise<Address> {
  return client.readContract({ address: factory, abi: verifiableFactoryAbi, functionName: "predictProxyAddress", args: [deployer, salt] });
}
export type { Hex };
