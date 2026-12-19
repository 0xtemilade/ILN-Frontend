import { GOVERNANCE_ERROR_CODES } from './error-codes.generated';
import type { ContractErrorInfo } from './errors';

export type GovernanceErrorCode =
  (typeof GOVERNANCE_ERROR_CODES)[keyof typeof GOVERNANCE_ERROR_CODES];

const shared =
  (message: string, remediation: string) =>
  (title: string): ContractErrorInfo => ({ title, message, remediation });

const adminConfig = shared(
  'The governance contract rejected this administrative setting.',
  'Review the value against the contract limits and submit it again as an admin.'
);
const veto = shared(
  'The governance contract rejected this veto step.',
  'Check the veto signer set and the approvals already recorded before retrying.'
);
const state = shared(
  'Governance is not in a state that allows this action.',
  'Reload the proposal. If this persists, report the proposal ID to the ILN team.'
);

export const GOVERNANCE_ERROR_MAP: Record<GovernanceErrorCode, ContractErrorInfo> = {
  AlreadyInitialized: {
    title: 'Already Initialized',
    message: 'The governance contract is already initialized.',
    remediation: 'No further action is needed.',
  },
  ProposalNotFound: {
    title: 'Proposal Not Found',
    message: 'No proposal exists with this ID.',
    remediation: 'Reload the proposal list and pick an existing proposal.',
  },
  VotingEnded: {
    title: 'Voting Has Ended',
    message: 'The voting window for this proposal has closed.',
    remediation: 'No more votes can be cast. Reload to see the result.',
  },
  ProposalNotActive: {
    title: 'Proposal Not Active',
    message: 'This proposal is no longer open for this action.',
    remediation: 'Reload and check the proposal status.',
  },
  NoVotingPower: {
    title: 'No Voting Power',
    message: 'This wallet holds no voting power for this proposal.',
    remediation: 'Vote with an account that held or was delegated tokens at the snapshot.',
  },
  AlreadyVoted: {
    title: 'Already Voted',
    message: 'This wallet has already voted on this proposal.',
    remediation: 'No further vote is needed.',
  },
  VotingOngoing: {
    title: 'Voting Still Open',
    message: 'The voting window for this proposal has not closed yet.',
    remediation: 'Wait for the voting window to close, then retry.',
  },
  QuorumNotReached: {
    title: 'Quorum Not Reached',
    message: 'The proposal did not receive enough votes to reach quorum.',
    remediation: 'Create a new proposal if the change is still needed.',
  },
  ProposalRejected: {
    title: 'Proposal Rejected',
    message: 'This proposal was rejected and cannot be executed.',
    remediation: 'Create a new proposal if the change is still needed.',
  },
  AlreadyResolved: {
    title: 'Proposal Already Resolved',
    message: 'This proposal has already been resolved.',
    remediation: 'Reload to see the final status.',
  },
  CannotDelegateToSelf: {
    title: 'Cannot Delegate To Yourself',
    message: 'The delegate address is your own wallet.',
    remediation: 'Enter a different delegate address.',
  },
  DelegationCyclePrevented: {
    title: 'Delegation Loop',
    message: 'This delegation would create a cycle.',
    remediation: 'Choose a delegate who does not delegate back to you.',
  },
  TimelockNotExpired: {
    title: 'Timelock Still Running',
    message: 'The execution delay for this proposal has not elapsed.',
    remediation: 'Wait for the timelock to expire, then execute again.',
  },
  Unauthorized: {
    title: 'Unauthorized Action',
    message: 'Your wallet is not authorized to perform this action.',
    remediation: 'Connect the account that holds the required role.',
  },
  NotAdmin: {
    title: 'Admin Only',
    message: 'Only the governance admin can perform this action.',
    remediation: 'Connect the admin wallet.',
  },
  NotVetoable: {
    title: 'Cannot Be Vetoed',
    message: 'The proposal cannot be vetoed in its current status.',
    remediation: 'Reload and check the proposal status.',
  },
  VetoPowerDisabled: {
    title: 'Veto Disabled',
    message: 'Veto power has been disabled by governance.',
    remediation: 'No veto is possible.',
  },
  InsufficientProposerBalance: {
    title: 'Balance Too Low To Propose',
    message: 'You do not hold the minimum token balance required to create a proposal.',
    remediation: 'Acquire more governance tokens, then retry.',
  },
  ExecutionFailed: {
    title: 'Execution Failed',
    message: 'The contract call made by this proposal failed. The proposal remains passed.',
    remediation: 'Check the target contract state, then execute again.',
  },
  MaxDelegationDepthExceeded: {
    title: 'Delegation Chain Too Long',
    message: 'This delegation exceeds the maximum chain depth.',
    remediation: 'Delegate to an address earlier in the chain.',
  },
  InsufficientHoldingPeriod: {
    title: 'Holding Period Not Met',
    message: 'Your tokens have not been held long enough to vote.',
    remediation: 'Wait for the holding period to pass before voting.',
  },
  ProposalCancelled: {
    title: 'Proposal Cancelled',
    message: 'This proposal was cancelled or superseded and cannot execute.',
    remediation: 'Reload the proposal list.',
  },
  ProposalAlreadyExecuted: {
    title: 'Already Executed',
    message: 'This proposal has already been executed.',
    remediation: 'No further action is needed.',
  },
  ProposerIdentityMismatch: {
    title: 'Wrong Proposer',
    message: 'Only the original proposer can perform this action.',
    remediation: 'Connect the wallet that created the proposal.',
  },
  InvalidQuorumBps: adminConfig('Invalid Quorum'),
  InvalidVetoMultisigConfig: adminConfig('Invalid Veto Signers'),
  InvalidProposalDeposit: adminConfig('Invalid Proposal Deposit'),
  InvalidExecutionDelay: adminConfig('Invalid Execution Delay'),
  ExecutionDelayOutOfBounds: adminConfig('Execution Delay Out Of Bounds'),
  InvalidMinProposalBalance: adminConfig('Invalid Proposal Threshold'),
  DelayReductionBypassesScheduled: adminConfig('Delay Reduction Blocked'),
  TimelockNotActive: adminConfig('Timelock Too Short'),
  VetoMultisigNotConfigured: veto('Veto Not Configured'),
  NotVetoSigner: veto('Not A Veto Signer'),
  VetoAlreadyApproved: veto('Veto Already Approved'),
  InvalidVetoTransition: veto('Invalid Veto Step'),
  VetoPowerAlreadyDisabled: veto('Veto Already Disabled'),
  ConsentRequired: veto('Signer Consent Required'),
  VetoReasonMismatch: veto('Veto Reason Mismatch'),
  NotInitialized: state('Governance Not Initialized'),
  InvalidStateTransition: state('Invalid Proposal Change'),
  InvalidTimelock: state('Invalid Timelock'),
  DepositAlreadySettled: state('Deposit Already Settled'),
  InvalidVoteAccounting: state('Vote Count Error'),
  ProposalStorageCorrupt: state('Proposal Data Error'),
  QuorumDataMissing: state('Quorum Data Missing'),
  SnapshotLedgerMissing: state('Snapshot Missing'),
  ContractPaused: state('Governance Paused'),
};

/** Returns the copy for a governance contract error number, if the number is known. */
export function describeGovernanceError(code: number): ContractErrorInfo | undefined {
  const name = (GOVERNANCE_ERROR_CODES as Readonly<Record<number, GovernanceErrorCode>>)[code];
  return name && GOVERNANCE_ERROR_MAP[name];
}
