import { DISPUTE_ENDPOINT, DISPUTE_REFERENCE_PATTERN } from './constants';

export interface DisputeSubmission {
  invoiceId: string;
  reason: string;
  files: File[];
  /** SEP-10 session token of the invoice payer. */
  token: string;
}

const GENERIC_FAILURE = 'Your dispute was not submitted. Please try again.';

const FAILURE_BY_STATUS: Record<number, string> = {
  401: 'Your wallet session has expired. Sign in again and resubmit.',
  404: 'The dispute service is unavailable. Your dispute was not submitted.',
  413: 'The evidence is too large for the server to accept. Remove or compress some files.',
  429: 'Too many attempts. Wait a minute and try again.',
};

function readString(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value ? value : null;
}

/**
 * Submits a dispute and resolves with its durable reference. Rejects on every other outcome,
 * including a 2xx response that does not carry a valid reference.
 */
export async function submitDispute(submission: DisputeSubmission): Promise<string> {
  const form = new FormData();
  form.append('invoiceId', submission.invoiceId);
  form.append('reason', submission.reason);
  submission.files.forEach((file) => form.append('evidence', file, file.name));

  let response: Response;
  try {
    response = await fetch(DISPUTE_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${submission.token}` },
      body: form,
    });
  } catch {
    throw new Error('Could not reach the dispute service. Your dispute was not submitted.');
  }

  // A missing route or a proxy error answers with HTML, which must never count as acceptance.
  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      readString(payload, 'error') ?? FAILURE_BY_STATUS[response.status] ?? GENERIC_FAILURE
    );
  }

  const referenceId = readString(payload, 'referenceId');
  if (!referenceId || !DISPUTE_REFERENCE_PATTERN.test(referenceId)) {
    throw new Error(
      'The dispute service did not confirm your submission. Your dispute may not have been recorded.'
    );
  }
  return referenceId;
}
