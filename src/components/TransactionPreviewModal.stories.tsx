import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import TransactionPreviewModal from './TransactionPreviewModal';
import { createTransactionStoryFixture } from './transaction/transactionStoryFixtures';

const fixture = createTransactionStoryFixture();

const meta: Meta<typeof TransactionPreviewModal> = {
  title: 'Components/Transaction/TransactionPreviewModal',
  component: TransactionPreviewModal,
  parameters: {
    layout: 'fullscreen',
  },
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Clean: Story = {
  args: {
    decoded: fixture.decoded,
    expectedAction: 'fund_invoice',
    rawXdr: fixture.rawXdr,
    previewContext: {
      walletAddress: fixture.decoded.sourceAccount,
      invoiceToken: { symbol: 'USDC', decimals: 6 },
    },
    onConfirm: fn(),
    onCancel: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: /sign transaction/i }));
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
};

export const Mismatch: Story = {
  args: {
    decoded: fixture.decoded,
    expectedAction: 'cast_vote',
    rawXdr: fixture.rawXdr,
    previewContext: {
      walletAddress: fixture.decoded.sourceAccount,
      invoiceToken: { symbol: 'USDC', decimals: 6 },
    },
    onConfirm: fn(),
    onCancel: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'Suspicious transaction pattern detected'
    );
    await expect(canvas.getByText(/Expected cast_vote, but the payload calls fund_invoice/))
      .toBeInTheDocument();
  },
};

export const Undecodable: Story = {
  args: {
    decoded: null,
    expectedAction: 'fund_invoice',
    rawXdr: 'not-valid-xdr',
    onConfirm: fn(),
    onCancel: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Unable to decode transaction')).toBeInTheDocument();
    await expect(canvas.getByText(/could not be decoded/i)).toBeInTheDocument();
  },
};
