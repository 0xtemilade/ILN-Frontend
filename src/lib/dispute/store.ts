import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { EvidenceType } from './evidence';

const EVIDENCE_BUCKET = 'dispute-evidence';

export class DisputeStoreConfigurationError extends Error {}

export interface EvidenceFile {
  name: string;
  type: EvidenceType;
  bytes: Uint8Array;
}

export interface DisputeRecord {
  contractId: string;
  invoiceId: string;
  payer: string;
  reason: string;
  evidence: EvidenceFile[];
}

function getDisputeStore() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    // Never fall back to the anon key: the table and bucket are service-role only.
    throw new DisputeStoreConfigurationError(
      'Dispute persistence requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'
    );
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Stores the evidence and the dispute record, returning the reference only once both are
 * durable. Files already uploaded are removed when a later step fails.
 */
export async function storeDispute(dispute: DisputeRecord): Promise<string> {
  const client = getDisputeStore();
  const bucket = client.storage.from(EVIDENCE_BUCKET);
  const referenceId = `DSP-${randomUUID()}`;
  const uploadedPaths: string[] = [];

  try {
    const evidence = [];
    for (const [index, file] of dispute.evidence.entries()) {
      const path = `${referenceId}/${index + 1}.${file.type.extension}`;
      const { error } = await bucket.upload(path, file.bytes, { contentType: file.type.mime });
      if (error) throw new Error(`Failed to store dispute evidence: ${error.message}`);
      uploadedPaths.push(path);
      evidence.push({
        path,
        name: file.name,
        type: file.type.mime,
        size: file.bytes.byteLength,
        sha256: createHash('sha256').update(file.bytes).digest('hex'),
      });
    }

    const { error } = await client.from('dispute_submissions').insert({
      reference_id: referenceId,
      contract_id: dispute.contractId,
      invoice_id: dispute.invoiceId,
      payer: dispute.payer,
      reason: dispute.reason,
      evidence,
    });
    if (error) throw new Error(`Failed to store dispute: ${error.message}`);
  } catch (error) {
    if (uploadedPaths.length > 0) {
      const { error: cleanupError } = await bucket.remove(uploadedPaths);
      if (cleanupError) {
        console.error(`Orphaned dispute evidence under ${referenceId}:`, cleanupError.message);
      }
    }
    throw error;
  }

  return referenceId;
}
