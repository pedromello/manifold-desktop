import { expect, it } from 'vitest';
import { updateDownloadMetrics } from './download-metrics';

it('waits for a stable sample before estimating speed and remaining time', () => {
  const initial = updateDownloadMetrics(undefined, 0, 10_000, 0);
  const early = updateDownloadMetrics(initial.state, 1_000, 10_000, 500);
  const measured = updateDownloadMetrics(early.state, 2_000, 10_000, 1_000);

  expect(early.bytesPerSecond).toBeUndefined();
  expect(measured.bytesPerSecond).toBe(2_000);
  expect(measured.estimatedSecondsRemaining).toBe(4);
});

it('averages bytes over the available part of the three-second window', () => {
  const first = updateDownloadMetrics(undefined, 0, 10_000, 0);
  const measured = updateDownloadMetrics(first.state, 2_000, 10_000, 1_000);
  const smoothed = updateDownloadMetrics(measured.state, 3_000, 10_000, 2_000);

  expect(smoothed.bytesPerSecond).toBe(1_500);
  expect(smoothed.estimatedSecondsRemaining).toBe(5);
});

it('hides stale estimates after a prolonged period without progress', () => {
  const first = updateDownloadMetrics(undefined, 0, 10_000, 0);
  const measured = updateDownloadMetrics(first.state, 2_000, 10_000, 1_000);
  const stalled = updateDownloadMetrics(measured.state, 2_000, 10_000, 6_500);

  expect(stalled.bytesPerSecond).toBeUndefined();
  expect(stalled.estimatedSecondsRemaining).toBeUndefined();
});

it('starts a fresh sample when a download restarts from a lower offset', () => {
  const first = updateDownloadMetrics(undefined, 5_000, 10_000, 0);
  const restarted = updateDownloadMetrics(first.state, 0, 10_000, 1_000);

  expect(restarted.state.sampledBytes).toBe(0);
  expect(restarted.bytesPerSecond).toBeUndefined();
});

it('drops old bursts and interpolates the three-second boundary', () => {
  const start = updateDownloadMetrics(undefined, 0, 20000, 0);
  const burst = updateDownloadMetrics(start.state, 6000, 20000, 1000);
  const steady = updateDownloadMetrics(burst.state, 8000, 20000, 3000);
  const partial = updateDownloadMetrics(steady.state, 9500, 20000, 4500);
  expect(partial.bytesPerSecond).toBe(1000);
  expect(partial.estimatedSecondsRemaining).toBe(11);
});

it('bounds the history for long transfers', () => {
  let metrics = updateDownloadMetrics(undefined, 0, 500000, 0);
  for (let i = 1; i < 500; i++)
    metrics = updateDownloadMetrics(metrics.state, i * 750, 500000, i * 750);
  expect(metrics.bytesPerSecond).toBe(1000);
  expect(metrics.state.history?.length).toBeLessThanOrEqual(4);
});
