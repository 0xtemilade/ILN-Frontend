// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import jwt from 'jsonwebtoken';
import { POST } from '../app/api/dispute/route';
import { CONTRACT_ID, NETWORK_PASSPHRASE } from '@/constants';
import { DISPUTE_REFERENCE_PATTERN } from '@/lib/dispute/constants';

const getInvoice = vi.hoisted(() => vi.fn());
vi.mock('@/utils/soroban', () => ({ getInvoice }));

const supabase = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  insert: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: supabase.createClient }));

const JWT_SECRET = 'test-only-jwt-secret-with-enough-entropy';
const HOME_DOMAIN = 'auth.example.test';
const APP_DOMAIN = 'app.example.test';
const payer = Keypair.random().publicKey();
const stranger = Keypair.random().publicKey();
const REASON = 'The delivered work does not match the agreed scope.';
const PDF = new File(['%PDF-1.7 contract'], 'contract.pdf', { type: 'application/pdf' });
const PNG = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', {
  type: 'image/png',
});

let clientIp = 0;

function token(account = payer, overrides: jwt.SignOptions = {}, network = NETWORK_PASSPHRASE) {
  return jwt.sign({ account, network }, JWT_SECRET, {
    algorithm: 'HS256',
    issuer: HOME_DOMAIN,
    audience: APP_DOMAIN,
    expiresIn: 60,
    ...overrides,
  });
}

interface Submission {
  invoiceId?: string;
  reason?: string;
  files?: File[];
  authorization?: string | null;
}

function submit({
  invoiceId = '42',
  reason = REASON,
  files = [PDF, PNG],
  authorization = `Bearer ${token()}`,
}: Submission = {}) {
  const form = new FormData();
  form.append('invoiceId', invoiceId);
  form.append('reason', reason);
  files.forEach((file) => form.append('evidence', file, file.name));
  return POST(
    new NextRequest('http://localhost/api/dispute', {
      method: 'POST',
      body: form,
      headers: {
        // A distinct client per request keeps the rate limiter out of unrelated tests.
        'x-forwarded-for': `10.0.0.${++clientIp}`,
        ...(authorization ? { Authorization: authorization } : {}),
      },
    })
  );
}

describe('POST /api/dispute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('SEP10_SERVER_SECRET_KEY', Keypair.random().secret());
    vi.stubEnv('SEP10_HOME_DOMAIN', HOME_DOMAIN);
    vi.stubEnv('JWT_SECRET_KEY', JWT_SECRET);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', `https://${APP_DOMAIN}`);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role');
    getInvoice.mockResolvedValue({ id: 42n, payer, status: 'Funded' });
    supabase.upload.mockResolvedValue({ error: null });
    supabase.remove.mockResolvedValue({ error: null });
    supabase.insert.mockResolvedValue({ error: null });
    supabase.createClient.mockReturnValue({
      storage: { from: () => ({ upload: supabase.upload, remove: supabase.remove }) },
      from: () => ({ insert: supabase.insert }),
    });
  });

  it('stores the evidence and the record before returning a reference', async () => {
    const response = await submit();
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.referenceId).toMatch(DISPUTE_REFERENCE_PATTERN);
    expect(getInvoice).toHaveBeenCalledWith(42n);
    expect(supabase.upload.mock.calls.map(([path, , options]) => [path, options])).toEqual([
      [`${body.referenceId}/1.pdf`, { contentType: 'application/pdf' }],
      [`${body.referenceId}/2.png`, { contentType: 'image/png' }],
    ]);
    expect(supabase.insert).toHaveBeenCalledWith({
      reference_id: body.referenceId,
      contract_id: CONTRACT_ID,
      invoice_id: '42',
      payer,
      reason: REASON,
      evidence: [
        expect.objectContaining({ name: 'contract.pdf', sha256: expect.any(String) }),
        expect.objectContaining({ name: 'a.png', size: 8 }),
      ],
    });
  });

  it.each([
    ['no session', null],
    ['a malformed header', 'Basic abc'],
    ['a forged token', `Bearer ${jwt.sign({ account: payer }, 'another-secret')}`],
    ['an expired token', `Bearer ${token(payer, { expiresIn: -10 })}`],
    ['a token for another audience', `Bearer ${token(payer, { audience: 'evil.test' })}`],
    ['a token for another network', `Bearer ${token(payer, {}, 'Other Network')}`],
  ])('rejects %s before reading the invoice', async (_label, authorization) => {
    const response = await submit({ authorization });
    expect(response.status).toBe(401);
    expect(getInvoice).not.toHaveBeenCalled();
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it('rejects an authenticated wallet that is not the payer', async () => {
    const response = await submit({ authorization: `Bearer ${token(stranger)}` });
    expect(response.status).toBe(403);
    expect(supabase.upload).not.toHaveBeenCalled();
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it('rejects an invoice in a closed state', async () => {
    getInvoice.mockResolvedValue({ id: 42n, payer, status: 'Paid' });
    expect((await submit()).status).toBe(409);
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it('fails closed when the invoice cannot be read', async () => {
    getInvoice.mockRejectedValue(new Error('rpc down'));
    expect((await submit()).status).toBe(502);
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it.each<[string, Submission]>([
    ['a non-numeric invoice ID', { invoiceId: '42abc' }],
    ['an invoice ID beyond u64', { invoiceId: '18446744073709551616' }],
    ['a short reason', { reason: 'too short' }],
    ['too many files', { files: Array(6).fill(PDF) }],
    ['an empty file', { files: [new File([], 'empty.pdf', { type: 'application/pdf' })] }],
    ['a file over 10MB', { files: [new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf')] }],
    [
      'content that does not match the declared type',
      { files: [new File(['<svg onload="alert(1)"/>'], 'x.png', { type: 'image/png' })] },
    ],
  ])('rejects %s', async (_label, submission) => {
    expect((await submit(submission)).status).toBe(400);
    expect(supabase.upload).not.toHaveBeenCalled();
    expect(supabase.insert).not.toHaveBeenCalled();
  });

  it('removes uploaded evidence and returns no reference when the record cannot be saved', async () => {
    supabase.insert.mockResolvedValue({ error: { message: 'relation does not exist' } });
    const response = await submit();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).not.toHaveProperty('referenceId');
    expect(body.error).not.toContain('relation');
    expect(supabase.remove).toHaveBeenCalledWith([
      expect.stringMatching(/\/1\.pdf$/),
      expect.stringMatching(/\/2\.png$/),
    ]);
  });

  it('returns 503 instead of falling back to another credential when storage is unconfigured', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    expect((await submit()).status).toBe(503);
    expect(supabase.createClient).not.toHaveBeenCalled();
  });
});
