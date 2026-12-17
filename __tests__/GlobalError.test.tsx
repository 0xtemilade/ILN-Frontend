import { renderToStaticMarkup } from 'react-dom/server';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import GlobalError from '../app/global-error';

const reportError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/errorTracking', () => ({ reportError }));

it('reports root render errors and lets the user retry', () => {
  const error = Object.assign(new Error('layout crashed'), { digest: 'abc123' });
  const reset = vi.fn();
  // GlobalError renders <html>, so it has to be mounted on the document itself.
  render(<GlobalError error={error} reset={reset} />, {
    container: document,
    baseElement: document,
  } as never);

  expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
    source: 'app/global-error',
    digest: 'abc123',
  });
  fireEvent.click(screen.getByText('Try again'));
  expect(reset).toHaveBeenCalledTimes(1);
});

it('does not expose error details to the user', () => {
  const html = renderToStaticMarkup(
    <GlobalError error={new Error('secret detail')} reset={vi.fn()} />
  );
  expect(html).not.toContain('secret detail');
});
