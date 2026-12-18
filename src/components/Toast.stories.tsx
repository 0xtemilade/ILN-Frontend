import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import Toast from './Toast';

const meta: Meta<typeof Toast> = {
  title: 'Components/Toast',
  component: Toast,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    onClose: { action: 'closed' },
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Success: Story = {
  args: {
    toast: {
      type: 'success',
      title: 'Transaction confirmed',
      message: 'Your invoice has been submitted successfully.',
    },
    onClose: fn(),
  },
};

export const Pending: Story = {
  args: {
    toast: {
      type: 'pending',
      title: 'Processing',
      message: 'Waiting for wallet signature...',
    },
    onClose: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Processing')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Close toast' }));
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
};

export const Error: Story = {
  args: {
    toast: {
      type: 'error',
      title: 'Transaction failed',
      message: 'Insufficient balance for this transaction.',
    },
    onClose: fn(),
  },
};

export const WithTxHash: Story = {
  args: {
    toast: {
      type: 'success',
      title: 'Invoice submitted',
      message: 'Invoice is now live on testnet.',
      txHash: 'a1b2c3d4e5f6...',
    },
    onClose: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole('link', { name: /view on stellar expert/i })
    ).toHaveAttribute('href', expect.stringContaining('/tx/'));
  },
};

export const WithAction: Story = {
  args: {
    toast: {
      type: 'success',
      title: 'Invoice submitted',
      message: 'Invoice is now live.',
      action: { label: 'View Invoice', onClick: () => {} },
    },
    onClose: fn(),
  },
};

export const Cancelled: Story = {
  args: {
    toast: {
      type: 'info',
      title: 'Transaction cancelled',
      message: 'Signature declined in wallet. No changes were made.',
    },
    onClose: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Transaction cancelled')).toBeInTheDocument();
    await expect(canvas.getByText(/No changes were made/i)).toBeInTheDocument();
  },
};

export const WrongNetwork: Story = {
  args: {
    toast: {
      type: 'error',
      title: 'Wrong network',
      message:
        'Wrong network detected. Switch your wallet to the required network, then try again.',
    },
    onClose: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Wrong network')).toBeInTheDocument();
    await expect(canvas.getByText(/Switch your wallet/i)).toBeInTheDocument();
  },
};

export const FailedWithRetry: Story = {
  args: {
    toast: {
      type: 'error',
      title: 'Transaction failed',
      message: 'The contract rejected this operation.',
      action: { label: 'Retry', onClick: fn() },
    },
    onClose: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Retry' }));
    await expect(args.toast.action?.onClick).toHaveBeenCalledTimes(1);
  },
};

export const UnknownOutcome: Story = {
  args: {
    toast: {
      type: 'warning',
      title: 'Still confirming — outcome unknown',
      message:
        'The confirmation window expired. The transaction may still land; do not submit it again.',
    },
    onClose: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Still confirming — outcome unknown')).toBeInTheDocument();
    await expect(canvas.getByText(/do not submit it again/i)).toBeInTheDocument();
  },
};
