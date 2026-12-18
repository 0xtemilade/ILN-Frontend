/** Contract shared by the dispute form and `app/api/dispute/route.ts`. See docs/api-routes.md. */
export const DISPUTE_ENDPOINT = '/api/dispute';

export const MIN_REASON_LENGTH = 20;
export const MAX_REASON_LENGTH = 5_000;
export const MAX_EVIDENCE_FILES = 5;
export const MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024;

/** `DSP-` followed by a UUID. Anything else is not a reference to a stored dispute. */
export const DISPUTE_REFERENCE_PATTERN =
  /^DSP-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
