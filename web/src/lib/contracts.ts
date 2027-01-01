import { BaseError, ContractFunctionRevertedError, encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from 'viem';

export const PQ_VAULT_FACTORY_ABI = parseAbi([
  'function createVault(address ecdsaOwner, bytes32 mlDsaPkHash, bytes32 slhDsaPk, uint256 ecdsaLimit, string label) external returns (address vault)',
  'function vaultsByOwner(address owner, uint256 index) external view returns (address)',
  'function isAegisVault(address vault) external view returns (bool)',
  'function allVaults(uint256 index) external view returns (address)',
  'function getVaultsByOwner(address owner) external view returns (address[])',
  'function totalVaults() external view returns (uint256)',
  'event VaultCreated(address indexed vault, address indexed ecdsaOwner, bytes32 mlDsaPkHash, bytes32 slhDsaPk, uint256 ecdsaLimit, string label)',
]);

export const HYBRID_PQ_VAULT_ABI = parseAbi([
  // Read state
  'function ecdsaOwner() external view returns (address)',
  'function mlDsaPkHash() external view returns (bytes32)',
  'function slhDsaPk() external view returns (bytes32)',
  'function ecdsaLimit() external view returns (uint256)',
  'function erc20EcdsaLimit(address token) external view returns (uint256)',
  'function nonce() external view returns (uint256)',
  'function ecdsaFrozen() external view returns (bool)',
  'function pqTxCount() external view returns (uint256)',
  'function label() external view returns (string)',
  // Writes
  'function spendRoutine(address payable to, uint256 amount) external',
  'function spendERC20Routine(address token, address to, uint256 amount) external',
  'function spendWithMLDSA(address token, address payable to, uint256 amount, uint256 deadline, bytes mlDsaPk, bytes mlDsaSig) external',
  'function updateLimitsWithMLDSA(uint256 newOkbLimit, address token, uint256 newTokenLimit, uint256 deadline, bytes mlDsaPk, bytes mlDsaSig) external',
  'function triggerQuantumFreeze(uint256 deadline, bytes mlDsaPk, bytes mlDsaSig) external',
  'function recoverWithSLHDSA(address newEcdsaOwner, bytes32 newMlDsaPkHash, uint256 deadline, bytes slhDsaSig) external',
  'function emergencyWithdrawWithSLHDSA(address token, address payable to, uint256 amount, uint256 deadline, bytes slhDsaSig) external',
  // Events
  'event Deposited(address indexed from, address indexed token, uint256 amount)',
  'event RoutineSpent(address indexed token, address indexed to, uint256 amount)',
  'event PQSpent(address indexed token, address indexed to, uint256 amount, uint256 nonce, address indexed relayer)',
  'event LimitsUpdated(uint256 newOkbLimit, address indexed token, uint256 newTokenLimit, uint256 nonce)',
  'event QuantumFrozen(address indexed triggeredBy, bool viaMLDSA, uint256 nonce)',
  'event VaultRecovered(address indexed newEcdsaOwner, bytes32 newMlDsaPkHash, uint256 nonce, address indexed relayer)',
  'event EmergencyWithdrawn(address indexed token, address indexed to, uint256 amount, uint256 nonce, address indexed relayer)',
  // Custom errors
  'error ZeroAddress()',
  'error ZeroCommitment()',
  'error Unauthorized()',
  'error VaultFrozen()',
  'error ExceedsEcdsaLimit()',
  'error DeadlineExpired()',
  'error InvalidMLDSAPublicKey()',
  'error InvalidMLDSASignature()',
  'error InvalidSLHDSASignature()',
  'error NativeTransferFailed()',
]);

export const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) external view returns (uint256)',
  'function decimals() external view returns (uint8)',
  'function symbol() external view returns (string)',
  'function name() external view returns (string)',
  'function transfer(address to, uint256 amount) external returns (bool)',
]);

// Domain-separated digest builders — MUST match HybridPQVault.sol byte-for-byte.

export function buildSpendDigest(params: {
  chainId: bigint;
  vault: Address;
  nonce: bigint;
  token: Address;
  to: Address;
  amount: bigint;
  deadline: bigint;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'string' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [params.chainId, params.vault, params.nonce, 'AEGIS_SPEND', params.token, params.to, params.amount, params.deadline],
    ),
  );
}

export function buildLimitDigest(params: {
  chainId: bigint;
  vault: Address;
  nonce: bigint;
  newOkbLimit: bigint;
  token: Address;
  newTokenLimit: bigint;
  deadline: bigint;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'string' },
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [
        params.chainId,
        params.vault,
        params.nonce,
        'AEGIS_LIMIT',
        params.newOkbLimit,
        params.token,
        params.newTokenLimit,
        params.deadline,
      ],
    ),
  );
}

export function buildFreezeDigest(params: {
  chainId: bigint;
  vault: Address;
  nonce: bigint;
  deadline: bigint;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'string' }, { type: 'uint256' }],
      [params.chainId, params.vault, params.nonce, 'AEGIS_FREEZE', params.deadline],
    ),
  );
}

export function buildRecoverDigest(params: {
  chainId: bigint;
  vault: Address;
  nonce: bigint;
  newEcdsaOwner: Address;
  newMlDsaPkHash: Hex;
  deadline: bigint;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'string' },
        { type: 'address' },
        { type: 'bytes32' },
        { type: 'uint256' },
      ],
      [
        params.chainId,
        params.vault,
        params.nonce,
        'AEGIS_RECOVER',
        params.newEcdsaOwner,
        params.newMlDsaPkHash,
        params.deadline,
      ],
    ),
  );
}

export function buildEmergencyWithdrawDigest(params: {
  chainId: bigint;
  vault: Address;
  nonce: bigint;
  token: Address;
  to: Address;
  amount: bigint;
  deadline: bigint;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'string' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [
        params.chainId,
        params.vault,
        params.nonce,
        'AEGIS_EMERGENCY_WITHDRAW',
        params.token,
        params.to,
        params.amount,
        params.deadline,
      ],
    ),
  );
}

const ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: 'Address cannot be the zero address (0x000…000).',
  ZeroCommitment: 'Post-quantum key commitment cannot be empty.',
  Unauthorized: 'Connected wallet is not authorized for this action (in unfrozen Hybrid Mode, only ecdsaOwner may submit).',
  VaultFrozen: 'Vault is Quantum Frozen. Routine ECDSA spending is locked — use ML-DSA-65 or SLH-DSA recovery.',
  ExceedsEcdsaLimit: 'Amount exceeds the per-tx ECDSA routine limit. Authorize with ML-DSA-65 keystore instead.',
  DeadlineExpired: 'Signature deadline has expired. Please try again.',
  InvalidMLDSAPublicKey: 'ML-DSA-65 public key does not match this vault’s onchain mlDsaPkHash.',
  InvalidMLDSASignature: 'X Layer ML-DSA-65 precompile rejected the signature (invalid signature or stale nonce).',
  InvalidSLHDSASignature: 'X Layer SLH-DSA-SHA2-128s precompile rejected the signature (wrong recovery key or stale nonce).',
  NativeTransferFailed: 'Native OKB transfer failed (insufficient vault balance or recipient rejected OKB).',
};

export function decodeVaultError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      if (errorName && ERROR_MESSAGES[errorName]) {
        return `${errorName}: ${ERROR_MESSAGES[errorName]}`;
      }
      if (errorName) return `Contract reverted: ${errorName}`;
    }
    return err.shortMessage || err.message;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
