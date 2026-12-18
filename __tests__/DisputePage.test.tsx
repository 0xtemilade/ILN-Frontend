import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DisputePage from '../app/pay/[id]/dispute/page';

const PAYER = 'GPAYER';
const REFERENCE = 'DSP-3f2b8c1e-9a4d-4c7b-8e21-5d6f7a8b9c0d';
const REASON = 'The delivered work does not match the agreed scope.';

vi.mock('@/utils/soroban', () => ({
  getInvoice: vi.fn(async () => ({
    id: 42n,
    payer: PAYER,
    freelancer: 'GFREELANCER',
    amount: 1_000_0000000n,
    status: 'Funded',
  })),
}));

const wallet = vi.hoisted(() => ({
  publicKey: 'GPAYER' as string | null,
  jwt: 'session-token' as string | null,
  authStatus: 'authenticated',
  connect: vi.fn(),
  retryAuthentication: vi.fn(),
}));
vi.mock('@/hooks/useAuthenticatedWallet', () => ({ useAuthenticatedWallet: () => wallet }));

const params = Object.assign(Promise.resolve({ id: '42' }), { _resolvedValue: { id: '42' } });
const file = new File(['%PDF-1.7'], 'contract.pdf', { type: 'application/pdf' });
const fetchMock = vi.fn();

async function renderWithDraft() {
  render(<DisputePage params={params} />);
  fireEvent.change(await screen.findByLabelText(/Reason for dispute/), {
    target: { value: REASON },
  });
  fireEvent.change(screen.getByLabelText(/Upload evidence/), { target: { files: [file] } });
}

describe('DisputePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(wallet, {
      publicKey: PAYER,
      jwt: 'session-token',
      authStatus: 'authenticated',
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('posts the documented multipart request and shows the returned reference', async () => {
    fetchMock.mockResolvedValue(Response.json({ referenceId: REFERENCE }, { status: 201 }));
    await renderWithDraft();
    fireEvent.click(screen.getByText('Submit Dispute'));

    expect(await screen.findByText(REFERENCE)).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/dispute');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer session-token' });
    expect(init.body.get('invoiceId')).toBe('42');
    expect(init.body.get('reason')).toBe(REASON);
    expect(init.body.getAll('evidence').map((f: File) => f.name)).toEqual(['contract.pdf']);
  });

  it.each<[string, () => Promise<Response>]>([
    ['a missing route', async () => new Response('<html>404</html>', { status: 404 })],
    ['a server error', async () => Response.json({ error: 'Not saved' }, { status: 500 })],
    ['malformed JSON', async () => new Response('<html>ok</html>', { status: 200 })],
    ['a missing reference', async () => Response.json({ success: true })],
    ['an invalid reference', async () => Response.json({ referenceId: 'unknown' })],
    ['a network failure', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('reports failure and keeps the draft on %s', async (_label, respond) => {
    fetchMock.mockImplementation(respond);
    await renderWithDraft();
    fireEvent.click(screen.getByText('Submit Dispute'));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Submit Dispute')).toBeEnabled());
    expect(screen.queryByText('Dispute submitted')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for dispute/)).toHaveValue(REASON);
    expect(screen.getByText(/contract\.pdf/)).toBeInTheDocument();
  });

  it('does not offer submission to a wallet that is not the payer', async () => {
    wallet.publicKey = 'GSTRANGER';
    render(<DisputePage params={params} />);
    expect(await screen.findByText(/Only the payer of this invoice/)).toBeInTheDocument();
    expect(screen.queryByText('Submit Dispute')).not.toBeInTheDocument();
  });

  it('keeps the draft and asks for a new sign-in when the session expires', async () => {
    wallet.jwt = null;
    wallet.authStatus = 'error';
    await renderWithDraft();
    fireEvent.click(screen.getByText('Sign in with wallet to submit'));
    expect(wallet.retryAuthentication).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Reason for dispute/)).toHaveValue(REASON);
  });
});
