import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import TransactionPreviewModal from './TransactionPreviewModal';
import { createTransactionStoryFixture } from './transaction/transactionStoryFixtures';

const fixture = createTransactionStoryFixture();

const meta: Meta<typeof TransactionPreviewModal> = {
  title: 'Components/SigningModal',
  component: TransactionPreviewModal,
  parameters: {
    layout: 'fullscreen',
  },
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof meta>;

export const SigningModal: Story = {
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
    await expect(canvas.getByText('Transaction Preview')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: /sign transaction/i }));
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
};
