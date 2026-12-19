import { CONTRACT_ERROR_CODES } from './error-codes.generated';

export const ENTRYPOINT_MISSING_PATTERN =
  /WasmVm.*MissingValue|MissingValue.*WasmVm|non-existent (?:export|function)|missing (?:export|function)/i;

/** Frontend-only codes that are matched by name and have no contract number. */
type ClientErrorCode =
  | 'InvoiceAlreadyPaid'
  | 'InvoiceCancelled'
  | 'CapExceeded'
  | 'InsufficientLiquidity'
  | 'InsufficientBalance'
  | 'TokenNotSupported'
  | 'InvalidInvoiceState';

export type ContractErrorCode =
  | (typeof CONTRACT_ERROR_CODES)[keyof typeof CONTRACT_ERROR_CODES]
  | ClientErrorCode;

export interface ContractErrorInfo {
  title: string;
  message: string;
  remediation?: string;
}

const adminConfigError = (title: string): ContractErrorInfo => ({
  title,
  message: 'The contract rejected this administrative configuration change.',
  remediation: 'Review the value against the contract limits and submit it again as an admin.',
});

const multisigError = (title: string): ContractErrorInfo => ({
  title,
  message: 'The contract rejected this multisig administration step.',
  remediation: 'Check the proposal, signer set and approval threshold before retrying.',
});

const internalError = (title: string): ContractErrorInfo => ({
  title,
  message: 'The contract detected an internal consistency problem and stopped the transaction.',
  remediation: 'Do not retry. Report the invoice ID and this error to the ILN team.',
});

export const CONTRACT_ERROR_MAP: Record<ContractErrorCode, ContractErrorInfo> = {
  InvalidDiscountRate: {
    title: 'Invalid Discount Rate',
    message: 'The discount rate must be between 0.01% and 50%.',
    remediation: 'Adjust the discount rate and try again.',
  },
  Unauthorized: {
    title: 'Unauthorized Action',
    message: 'Your wallet is not authorized to perform this action.',
    remediation: 'Check if you are using the correct connected wallet account.',
  },
  InvoiceNotFound: {
    title: 'Invoice Not Found',
    message: 'The requested invoice could not be found on the network.',
    remediation: 'Verify the invoice ID and ensure it was created successfully.',
  },
  AlreadyFunded: {
    title: 'Invoice Already Funded',
    message: 'This invoice has already been funded and cannot be funded again.',
    remediation: 'Read the invoice status first and stop funding once the invoice is funded.',
  },
  AlreadyPaid: {
    title: 'Invoice Already Paid',
    message: 'This invoice has already been fully paid.',
    remediation: 'No further action is required for this invoice.',
  },
  InvoiceAlreadyPaid: {
    title: 'Invoice Already Paid',
    message: 'This invoice has already been fully paid.',
    remediation: 'No further action is required for this invoice.',
  },
  NotFunded: {
    title: 'Invoice Not Funded',
    message: 'This invoice has not been funded yet.',
    remediation: 'Fund the invoice first, or wait until the correct state transition has occurred.',
  },
  InvalidAmount: {
    title: 'Invalid Amount',
    message: 'The provided amount is not acceptable to the contract.',
    remediation: 'Send a positive amount that matches the invoice rules and token decimals.',
  },
  InvalidDueDate: {
    title: 'Invalid Due Date',
    message: 'The due date is not valid for invoice creation or update.',
    remediation: 'Provide a future due date that satisfies the contract validation rules.',
  },
  InvoiceDefaulted: {
    title: 'Invoice Defaulted',
    message: 'This invoice has already defaulted and can no longer be settled normally.',
    remediation: 'Use the default or appeal flow instead of settlement or funding flows.',
  },
  NothingToClaim: {
    title: 'Nothing To Claim',
    message: 'There is no yield or claimable amount available yet.',
    remediation: 'Wait until the invoice has generated claimable yield, then retry the claim.',
  },
  NotYetDefaulted: {
    title: 'Invoice Not Yet Defaulted',
    message: 'This invoice has not reached the default threshold yet.',
    remediation:
      'Wait until the invoice is actually defaulted before using the default recovery flow.',
  },
  OverfundingRejected: {
    title: 'Overfunding Rejected',
    message: 'The funding attempt would exceed the invoice remaining amount.',
    remediation: 'Fund only the remaining unpaid amount, or read the remaining balance first.',
  },
  InvoiceExpired: {
    title: 'Invoice Expired',
    message: 'This invoice has expired and can no longer be processed.',
    remediation: 'You may need to request a new invoice from the issuer.',
  },
  BatchTooLarge: {
    title: 'Batch Too Large',
    message: 'The submitted batch exceeds the contract maximum batch size.',
    remediation: 'Split the request into smaller batches and retry.',
  },
  InvoiceCancelled: {
    title: 'Invoice Cancelled',
    message: 'This invoice was cancelled by the issuer.',
    remediation: 'Please contact the issuer for more details.',
  },
  AlreadyCancelled: {
    title: 'Invoice Already Cancelled',
    message: 'This invoice was already cancelled.',
    remediation: 'Treat the invoice as terminal and stop sending state-changing actions for it.',
  },
  AlreadyInitialized: {
    title: 'Contract Already Initialized',
    message: 'The contract was initialized more than once.',
    remediation: 'Run initialization only once per deployment.',
  },
  AlreadyAppealed: {
    title: 'Appeal Already Exists',
    message: 'An appeal already exists for this invoice.',
    remediation: 'Check whether an appeal is already open before creating another one.',
  },
  AppealWindowClosed: {
    title: 'Appeal Window Closed',
    message: 'The appeal deadline has passed.',
    remediation: 'Submit the appeal before the deadline, or update the contract configuration.',
  },
  NotDefaulted: {
    title: 'Invoice Not Defaulted',
    message: 'The invoice is not in the defaulted state required by this action.',
    remediation: 'Wait until the invoice is defaulted, then retry the default-specific action.',
  },
  AlreadyInQueue: {
    title: 'Already In Funding Queue',
    message: 'This LP has already joined the funding queue for this invoice.',
    remediation: 'Skip re-joining if the LP is already queued, or remove the existing entry first.',
  },
  NotApprovedFunder: {
    title: 'Not Approved Funder',
    message: 'This LP is not the funder approved by the priority queue.',
    remediation:
      'Wait for queue resolution and fund only when the contract assigns that LP as the approved funder.',
  },
  InvoiceAppealed: {
    title: 'Invoice Under Appeal',
    message: 'The invoice is currently in the appealed state.',
    remediation: 'Wait for the appeal to resolve before retrying settlement or closure flows.',
  },
  AlreadyDisputed: {
    title: 'Invoice Already Disputed',
    message: 'This invoice is already disputed.',
    remediation: 'Check dispute status before filing and avoid re-opening an active dispute.',
  },
  NotDisputed: {
    title: 'Invoice Not Disputed',
    message: 'The invoice is not in a disputed state.',
    remediation: 'Open a dispute first, or call the correct function for the current state.',
  },
  InvoiceDisputed: {
    title: 'Invoice Under Dispute',
    message: 'The invoice is under dispute and cannot proceed through normal settlement.',
    remediation: 'Resolve or dismiss the dispute before retrying normal invoice actions.',
  },
  DueDateTooSoon: {
    title: 'Due Date Too Soon',
    message: 'The due date is earlier than the minimum allowed horizon.',
    remediation: 'Choose a later due date that satisfies the contract minimum lead time.',
  },
  DueDateTooFar: {
    title: 'Due Date Too Far',
    message: 'The due date is later than the maximum allowed horizon.',
    remediation: 'Reduce the due date to fall within the contract configured maximum range.',
  },
  SelfInvoice: {
    title: 'Self-Invoice Not Allowed',
    message: 'The payer and invoice creator are the same address.',
    remediation: 'Use distinct payer and submitter addresses before resubmitting.',
  },
  OverpaymentRejected: {
    title: 'Overpayment Rejected',
    message: 'The payment amount exceeds the remaining amount due.',
    remediation: 'Pay exactly the remaining amount or query the outstanding balance first.',
  },
  PayerReputationTooLow: {
    title: 'Payer Reputation Too Low',
    message: 'The payer reputation is below the configured minimum threshold.',
    remediation:
      'Improve the payer reputation score, or adjust the minimum threshold through governance.',
  },
  PayerUnverified: {
    title: 'Payer Not Verified',
    message: 'The oracle did not verify the payer when verification was required.',
    remediation: 'Use a verified payer account, or disable payer verification if not required.',
  },
  OracleDataStale: {
    title: 'Oracle Data Stale',
    message: 'The oracle response is older than the configured freshness window.',
    remediation: 'Refresh the oracle data and retry the transaction.',
  },
  OracleCircuitOpen: {
    title: 'Oracle Circuit Open',
    message:
      'The oracle verification circuit breaker is open after repeated stale data, so funding was rejected.',
    remediation:
      'Wait for the oracle feed to recover and the circuit to reset before retrying funding.',
  },
  CapExceeded: {
    title: 'Governance Cap Exceeded',
    message:
      'The requested invoice amount exceeds the current governance TVL or invoice-size cap during rollout.',
    remediation:
      'Lower the invoice amount to fit within the active launch cap, or wait for governance to increase limits.',
  },
  MaxInvoiceAmountExceeded: {
    title: 'Max Invoice Amount Exceeded',
    message:
      'The invoice amount exceeds the maximum allowed by the current contract configuration.',
    remediation: 'Split the invoice into smaller amounts or request a governance cap increase.',
  },
  GlobalVolumeCapExceeded: {
    title: 'Global Volume Cap Exceeded',
    message: 'This transaction would exceed the contract global volume cap.',
    remediation:
      'Wait for the volume window to reset or request a cap increase through governance.',
  },
  QueueNotMature: {
    title: 'Funding Queue Not Mature',
    message: 'The funding queue has not matured enough to resolve.',
    remediation: 'Wait for the queue window to elapse before resolving the invoice.',
  },
  InsufficientLiquidity: {
    title: 'Insufficient Liquidity',
    message: 'There is not enough liquidity available in the pool to complete this transaction.',
    remediation: 'Please try a smaller amount or wait for more liquidity to be added.',
  },
  InsufficientBalance: {
    title: 'Insufficient Balance',
    message: 'Your wallet does not have enough balance to cover the transaction.',
    remediation: 'Ensure you have enough funds, including necessary network fees.',
  },
  ArithmeticOverflow: {
    title: 'Calculation Error',
    message: 'A mathematical error occurred during the transaction.',
    remediation: 'Please review the transaction amounts and try again.',
  },
  TokenNotSupported: {
    title: 'Unsupported Token',
    message: 'The selected token asset is not supported by this contract.',
    remediation: 'Try using a different asset for this transaction.',
  },
  ContractPaused: {
    title: 'Contract Paused',
    message: 'The smart contract is currently paused for maintenance or security reasons.',
    remediation: 'Please try again later when the network resumes operations.',
  },
  InvalidInvoiceState: {
    title: 'Invalid Invoice State',
    message: 'The invoice is not in the correct state to perform this action.',
    remediation: 'Verify the current status of the invoice before proceeding.',
  },
  FeeOnTransferToken: {
    title: 'Unsupported Token Type',
    message:
      'This token implements fee-on-transfer and cannot be added to the ILN allowlist. Tokens must transfer the exact amount specified.',
    remediation: 'Choose a standard token that transfers the full amount without deducting a fee.',
  },
  InvalidMultisigConfig: {
    title: 'Invalid Multisig Configuration',
    message: 'The multisig configuration for this action is invalid or incomplete.',
    remediation: 'Verify the multisig signer setup and required thresholds before retrying.',
  },
  AccountFrozen: {
    title: 'Account Frozen',
    message: 'The token trustline of an account in this transaction is frozen or missing.',
    remediation:
      'Restore or add the trustline for this token, or ask the asset issuer to authorize the account.',
  },
  AmountTooSmall: {
    title: 'Amount Too Small',
    message: 'The invoice amount is below the contract minimum.',
    remediation: 'Increase the invoice amount and submit again.',
  },
  RateLimited: {
    title: 'Too Many Requests',
    message: 'This action was repeated before its cooldown period ended.',
    remediation: 'Wait a moment, then try again.',
  },
  NoPriceSource: {
    title: 'Price Unavailable',
    message: 'No price source is registered or responding for this token.',
    remediation: 'Wait for the price feed to recover before retrying.',
  },
  AllPriceSourcesRejected: {
    title: 'Price Sources Disagree',
    message: 'Every price source deviated too far from the others, so no price could be validated.',
    remediation: 'Wait for the price feeds to converge before retrying.',
  },
  PriceQuorumNotMet: {
    title: 'Not Enough Price Sources',
    message: 'Too few price sources responded to meet the required quorum.',
    remediation: 'Wait for more price feeds to recover before retrying.',
  },
  InsufficientTwapObservations: {
    title: 'Not Enough Price History',
    message: 'There are not yet enough price observations to compute an average price.',
    remediation: 'Wait for more observations to be recorded, then retry.',
  },
  OracleTimestampRegression: {
    title: 'Oracle Data Rejected',
    message:
      'The oracle returned data older than what it reported before, so funding was rejected.',
    remediation: 'Wait for the oracle to publish newer data before retrying.',
  },
  OracleDuplicateUpdate: {
    title: 'Oracle Not Updating',
    message: 'The oracle keeps returning the same data, so funding was rejected.',
    remediation: 'Wait for the oracle to publish newer data before retrying.',
  },
  TokenDecimalsUnavailable: {
    title: 'Token Precision Unavailable',
    message: 'The token does not report its decimals, so it cannot be used.',
    remediation: 'Choose a supported standard token.',
  },
  TokenDecimalsNotConfigured: {
    title: 'Token Not Fully Configured',
    message: 'The token is allowlisted but its decimals are not registered.',
    remediation: 'Use another token, or ask an admin to register this token again.',
  },
  TokenAuthorizationUnavailable: {
    title: 'Unsupported Token Type',
    message:
      'The token does not expose the authorization check required to detect frozen accounts.',
    remediation: 'Choose a supported Stellar Asset Contract token.',
  },
  InsufficientContractBalance: {
    title: 'Contract Balance Too Low',
    message: 'The contract does not hold enough unreserved tokens to make this payout.',
    remediation: 'Do not retry. Report the invoice ID and token to the ILN team.',
  },
  QueueFull: {
    title: 'Funding Queue Full',
    message: 'The funding queue is full and your LP score does not exceed the lowest queued score.',
    remediation: 'Choose another invoice, or retry after the queue is resolved.',
  },
  ScoreBelowTieMargin: {
    title: 'LP Score Too Low To Join',
    message:
      'Your LP score does not exceed the current best score in the queue by the required margin.',
    remediation: 'Choose another invoice, or build your score by funding more invoices.',
  },
  QueueNotStalled: {
    title: 'Queue Not Recoverable Yet',
    message: 'The funding queue is not stalled or its grace period has not elapsed.',
    remediation: 'Wait for the grace period to pass before recovering the queue.',
  },
  Reentrancy: internalError('Reentrant Call Blocked'),
  QueueIndexOutOfBounds: internalError('Funding Queue Error'),
  FunderIndexOutOfBounds: internalError('Funder List Error'),
  QueueStateArchived: internalError('Funding Queue Unavailable'),
  IncompatibleInterfaceVersion: adminConfigError('Incompatible Contract Version'),
  InvalidTwapWindow: adminConfigError('Invalid Price Window'),
  InvalidDecayRate: adminConfigError('Invalid Decay Rate'),
  InvalidRepThreshold: adminConfigError('Invalid Reputation Threshold'),
  InvalidTokenDecimals: adminConfigError('Invalid Token Decimals'),
  TooManyPriceSources: adminConfigError('Too Many Price Sources'),
  TooManyIdentityOracles: adminConfigError('Too Many Identity Oracles'),
  InvalidIdentityQuorum: adminConfigError('Invalid Identity Quorum'),
  TooManyFeeTiers: adminConfigError('Too Many Fee Tiers'),
  InvalidFeeRate: adminConfigError('Invalid Fee Rate'),
  UpgradeRemovesTtlFields: adminConfigError('Upgrade Blocked'),
  RollbackUnsafe: adminConfigError('Rollback Blocked'),
  MultisigAlreadyConfigured: multisigError('Multisig Already Configured'),
  MultisigNotConfigured: multisigError('Multisig Not Configured'),
  NotAuthorizedSigner: multisigError('Not An Authorized Signer'),
  DuplicateProposal: multisigError('Duplicate Proposal'),
  ProposalNotFound: multisigError('Proposal Not Found'),
  ProposalAlreadyExecuted: multisigError('Proposal Already Executed'),
  ProposalExpired: multisigError('Proposal Expired'),
  AlreadySigned: multisigError('Already Signed'),
  ThresholdNotReached: multisigError('Approval Threshold Not Reached'),
  RotationAlreadyPending: multisigError('Signer Rotation Pending'),
  RotationNotFound: multisigError('No Signer Rotation'),
  RotationTimelockNotExpired: multisigError('Signer Rotation Locked'),
};

export const UNKNOWN_CONTRACT_ERROR: ContractErrorInfo = {
  title: 'Transaction Failed',
  message: 'The transaction could not be completed due to an unexpected error.',
  remediation: 'Please try again or contact support if the issue persists.',
};

const ERROR_CODE_KEYS = (Object.keys(CONTRACT_ERROR_MAP) as ContractErrorCode[]).sort(
  (a, b) => b.length - a.length
);

const CONTRACT_ERROR_NUMBERS: Readonly<Record<number, ContractErrorCode>> = CONTRACT_ERROR_CODES;

/**
 * Attempts to extract a known ContractErrorCode from a variety of error shapes.
 */
export function parseContractError(error: unknown): ContractErrorCode | null {
  if (!error) return null;

  // Gather strings to search in
  const representations: string[] = [];

  if (typeof error === 'string') {
    representations.push(error);
  } else if (error instanceof Error) {
    representations.push(error.message);
    representations.push(error.name);
  } else if (typeof error === 'object') {
    try {
      // In Soroban, errors sometimes come back as JSON payloads
      representations.push(JSON.stringify(error));

      const record = error as Record<string, unknown>;
      if (typeof record.message === 'string') representations.push(record.message);
      if (typeof record.error === 'string') representations.push(record.error);
    } catch {
      // Ignore stringify errors (e.g. circular refs)
    }
  }

  // Soroban host errors carry only the number, e.g. Error(Contract, #71),
  // so it is authoritative over any variant name found in the surrounding text.
  for (const rep of representations) {
    const match = /Error\(Contract,\s*#(\d+)\)/.exec(rep);
    const code = match && CONTRACT_ERROR_NUMBERS[Number(match[1])];
    if (code) return code;
  }

  for (const code of ERROR_CODE_KEYS) {
    if (representations.some((rep) => rep.includes(code))) return code;
  }

  // Natural-language cap mentions.
  if (representations.some((rep) => /\b(?:cap[_\s-]?exceeded)\b/i.test(rep))) {
    return 'CapExceeded';
  }

  return null;
}
