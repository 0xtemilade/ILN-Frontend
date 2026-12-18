import { NextRequest, NextResponse } from 'next/server';
import { CONTRACT_ID } from '@/constants';
import { AuthenticationError } from '@/lib/auth/errors';
import { requireWalletSession } from '@/lib/auth/session';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILES,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
} from '@/lib/dispute/constants';
import { detectEvidenceType } from '@/lib/dispute/evidence';
import {
  DisputeStoreConfigurationError,
  storeDispute,
  type EvidenceFile,
} from '@/lib/dispute/store';
import { checkRateLimit, getClientKey } from '@/lib/rate-limit';
import { getInvoice, type Invoice } from '@/utils/soroban';

export const runtime = 'nodejs';

const RATE_LIMIT_MAX_REQUESTS = 5;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
// Every evidence file at its maximum size, plus room for the text fields and multipart framing.
const MAX_REQUEST_BYTES = MAX_EVIDENCE_FILES * MAX_EVIDENCE_FILE_BYTES + 1024 * 1024;
const MAX_U64 = 2n ** 64n - 1n;
const MAX_FILE_NAME_LENGTH = 255;
// States in which the contract rejects `dispute_invoice` for good.
const CLOSED_STATUSES = new Set(['Paid', 'Cancelled', 'Expired', 'Defaulted', 'Appealed']);

class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const invalid = (message: string) => new RequestError(400, 'invalid_request', message);

export async function POST(request: NextRequest) {
  const rateLimit = checkRateLimit(
    `dispute:${getClientKey(request)}`,
    RATE_LIMIT_MAX_REQUESTS,
    RATE_LIMIT_WINDOW_MS
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { code: 'rate_limit', error: 'Too many attempts. Wait a minute and try again.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  try {
    // Authenticate before buffering a potentially large upload.
    const account = requireWalletSession(request);
    const { invoiceId, reason, files } = await readSubmission(request);

    const invoice = await loadInvoice(invoiceId);
    if (invoice.payer !== account) {
      throw new RequestError(403, 'not_payer', 'Only the payer of this invoice can dispute it.');
    }
    if (CLOSED_STATUSES.has(invoice.status)) {
      throw new RequestError(409, 'not_disputable', 'This invoice can no longer be disputed.');
    }

    const referenceId = await storeDispute({
      contractId: CONTRACT_ID,
      invoiceId: invoiceId.toString(),
      payer: account,
      reason,
      evidence: await readEvidence(files),
    });
    return NextResponse.json({ referenceId }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

async function readSubmission(request: NextRequest) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_REQUEST_BYTES) {
    throw new RequestError(413, 'request_too_large', 'The evidence exceeds the upload limit.');
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw invalid('The request must be valid multipart/form-data.');
  }

  const rawInvoiceId = form.get('invoiceId');
  if (typeof rawInvoiceId !== 'string' || !/^\d{1,20}$/.test(rawInvoiceId)) {
    throw invalid('The invoice ID is invalid.');
  }
  const invoiceId = BigInt(rawInvoiceId);
  if (invoiceId > MAX_U64) throw invalid('The invoice ID is invalid.');

  const rawReason = form.get('reason');
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    throw invalid(
      `The reason must be between ${MIN_REASON_LENGTH} and ${MAX_REASON_LENGTH} characters.`
    );
  }

  const files: File[] = [];
  for (const entry of form.getAll('evidence')) {
    if (typeof entry === 'string') throw invalid('Evidence must be uploaded as files.');
    files.push(entry);
  }
  if (files.length > MAX_EVIDENCE_FILES) {
    throw invalid(`You can upload up to ${MAX_EVIDENCE_FILES} files.`);
  }
  for (const file of files) {
    if (file.size === 0) throw invalid(`File ${file.name} is empty.`);
    if (file.size > MAX_EVIDENCE_FILE_BYTES) {
      throw invalid(`File ${file.name} exceeds 10MB limit.`);
    }
  }

  return { invoiceId, reason, files };
}

async function readEvidence(files: File[]): Promise<EvidenceFile[]> {
  return Promise.all(
    files.map(async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = detectEvidenceType(bytes);
      if (!type) {
        throw invalid(`File ${file.name} must be a PDF, PNG, JPEG, GIF, WebP, AVIF or HEIC file.`);
      }
      return { name: file.name.slice(0, MAX_FILE_NAME_LENGTH), type, bytes };
    })
  );
}

async function loadInvoice(invoiceId: bigint): Promise<Invoice> {
  try {
    return await getInvoice(invoiceId);
  } catch (error) {
    // The contract read fails the same way for an unknown invoice and an RPC outage, so the
    // payer's authority cannot be established in either case.
    console.error('Dispute invoice lookup failed:', error);
    throw new RequestError(
      502,
      'invoice_unavailable',
      'The invoice could not be verified on-chain. Your dispute was not submitted.'
    );
  }
}

function toErrorResponse(error: unknown) {
  if (error instanceof RequestError) {
    return NextResponse.json({ code: error.code, error: error.message }, { status: error.status });
  }
  if (error instanceof AuthenticationError) {
    if (error.code === 'configuration_error') {
      console.error('Dispute authentication is not configured:', error.message);
      return unavailable();
    }
    return NextResponse.json({ code: error.code, error: error.message }, { status: 401 });
  }
  if (error instanceof DisputeStoreConfigurationError) {
    console.error(error.message);
    return unavailable();
  }
  console.error('Dispute submission error:', error);
  return NextResponse.json(
    { code: 'submission_failed', error: 'Your dispute could not be saved. Please try again.' },
    { status: 500 }
  );
}

function unavailable() {
  return NextResponse.json(
    { code: 'configuration_error', error: 'Dispute submission is currently unavailable.' },
    { status: 503 }
  );
}
