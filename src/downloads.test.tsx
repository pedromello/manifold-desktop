import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { DownloadJob } from './installation';
import { DownloadsPage } from './downloads';

const installation = vi.hoisted(() => ({
  cancel: vi.fn(),
  install: vi.fn(),
  update: vi.fn(),
  progress: {
    capyvarias: {
      gameSlug: 'capyvarias',
      title: 'Capyvarias',
      phase: 'extracting',
      downloadedBytes: 2048,
      totalBytes: 2048,
      version: '1.0.0',
      error: null,
      bytesPerSecond: undefined as number | undefined,
      estimatedSecondsRemaining: undefined as number | undefined,
    } as DownloadJob,
  },
}));

vi.mock('./installation', () => ({
  useInstallations: () => installation,
}));

const original = { ...installation.progress.capyvarias };

afterEach(() => {
  cleanup();
  localStorage.removeItem('manifold.downloadCharacters');
  installation.cancel.mockReset();
  installation.install.mockReset();
  installation.update.mockReset();
  installation.progress.capyvarias = { ...original };
});

it('shows a localized speed and ETA only while bytes are downloading', () => {
  installation.progress.capyvarias.phase = 'downloading';
  installation.progress.capyvarias.bytesPerSecond = 1_024;
  installation.progress.capyvarias.estimatedSecondsRemaining = 90;
  render(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );

  expect(screen.getByText(/1 KB\/s/)).toBeInTheDocument();
  expect(screen.getByText(/2 min remaining/)).toBeInTheDocument();
});

it('announces extraction progress with accessible progress semantics', () => {
  render(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );

  expect(screen.getByText('Extracting files')).toBeInTheDocument();
  expect(
    screen.getByRole('progressbar', { name: 'Capyvarias progress' }),
  ).toHaveAttribute('aria-valuenow', '100');
  expect(
    screen.getByRole('button', { name: 'Cancel download' }),
  ).toBeInTheDocument();
});

it('shows localized feedback when cancellation fails', async () => {
  installation.cancel.mockRejectedValueOnce(new Error('native error'));
  render(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Cancel download' }));

  expect(
    await screen.findByText('This download could not be cancelled.'),
  ).toBeInTheDocument();
});

function showJob(changes: Partial<DownloadJob>) {
  installation.progress.capyvarias = { ...original, ...changes };
  return render(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );
}

it('keeps a queued update out of the active transfers', () => {
  showJob({ phase: 'queued', operation: 'update', totalBytes: 0 });
  expect(screen.getByRole('heading', { name: /Queued/ })).toBeInTheDocument();
  expect(screen.getByText('Update')).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

it('does not announce an invented percentage for an unknown total', () => {
  showJob({ phase: 'verifying_update', totalBytes: 0, downloadedBytes: 0 });
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  expect(screen.queryByText('0%')).not.toBeInTheDocument();
});

it.each(['downloading_update', 'full_fallback'] as const)(
  'shows transfer metrics for %s',
  (phase) => {
    showJob({
      phase,
      downloadedBytes: 1024,
      bytesPerSecond: 512,
      estimatedSecondsRemaining: 2,
    });
    expect(screen.getByText('512 B/s')).toBeInTheDocument();
    expect(screen.getByText('2 s remaining')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
  },
);

it('clamps progress when the estimate changes', () => {
  showJob({ phase: 'downloading', downloadedBytes: 2300, totalBytes: 2048 });
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '100',
  );
});

it('keeps raw native failures private and omits retry when it cannot help', () => {
  showJob({
    phase: 'failed',
    error: 'raw failure',
    errorCode: 'ACCOUNT_DISABLED',
    retryable: false,
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'This account cannot access downloads',
  );
  expect(screen.queryByText(/raw failure/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Try again' }),
  ).not.toBeInTheDocument();
});

it('retries the original update rather than starting a fresh installation', () => {
  showJob({
    phase: 'failed',
    operation: 'update',
    retryable: true,
    artwork: 'cover.png',
  });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(installation.update).toHaveBeenCalledWith(
    'capyvarias',
    'Capyvarias',
    'cover.png',
  );
  expect(installation.install).not.toHaveBeenCalled();
});

it('clears pending cancellation after an event and allows another attempt', async () => {
  installation.cancel.mockResolvedValue(undefined);
  const { rerender } = showJob({ phase: 'downloading' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel download' }));
  expect(screen.getByRole('button', { name: 'Cancelling…' })).toBeDisabled();
  installation.progress.capyvarias = { ...original, phase: 'cancelled' };
  rerender(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );
  expect(screen.getByText('Cancelled')).toBeInTheDocument();
  expect(screen.queryByText('Cancelling…')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(installation.install).toHaveBeenCalledOnce();
  installation.progress.capyvarias = { ...original, phase: 'downloading' };
  rerender(
    <MemoryRouter>
      <DownloadsPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole('button', { name: 'Cancel download' })).toBeEnabled();
});

it('does not round an incomplete transfer up to 100%', () => {
  showJob({ phase: 'downloading', downloadedBytes: 2047, totalBytes: 2048 });
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '99',
  );
});

it('puts the character on the measured progress without changing the percentage', () => {
  const { container } = showJob({
    phase: 'downloading',
    downloadedBytes: 512,
    delivery: { level: 2 },
  });
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '25',
  );
  expect(container.querySelector('[data-carrier="horse"]')).toBeInTheDocument();
  expect(container.querySelector('.carrier-window')).toHaveAttribute(
    'aria-hidden',
    'true',
  );
});
it('disables both characters and the highlight while keeping progress', () => {
  localStorage.setItem('manifold.downloadCharacters', 'false');
  const { container } = showJob({
    phase: 'downloading_update',
    downloadedBytes: 512,
    delivery: { level: 6 },
  });
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '25',
  );
  expect(container.querySelector('.carrier-window,.transfer-pulse')).toBeNull();
});
it.each(['verifying', 'installing', 'extracting', 'applying_update'] as const)(
  'uses a plain bar during %s',
  (phase) => {
    const { container } = showJob({
      phase,
      downloadedBytes: 512,
      delivery: { level: 5 },
    });
    expect(
      container.querySelector('.carrier-window,.transfer-pulse'),
    ).toBeNull();
  },
);
