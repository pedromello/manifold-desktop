const MIN_SAMPLE_DURATION_MS = 750;
const STALLED_SAMPLE_DURATION_MS = 5_000;
const WINDOW_MS = 3000;
type Reading = { sampledAtMs: number; sampledBytes: number };

export type DownloadMetricState = Reading & {
  history?: Reading[];
  bytesPerSecond?: number;
};

export type DownloadMetrics = {
  state: DownloadMetricState;
  bytesPerSecond?: number;
  estimatedSecondsRemaining?: number;
};

function result(
  state: DownloadMetricState,
  downloadedBytes: number,
  totalBytes: number,
): DownloadMetrics {
  const bytesPerSecond = state.bytesPerSecond;
  if (!bytesPerSecond || bytesPerSecond <= 0 || downloadedBytes >= totalBytes) {
    return { state, bytesPerSecond };
  }
  return {
    state,
    bytesPerSecond,
    estimatedSecondsRemaining: Math.ceil(
      (totalBytes - downloadedBytes) / bytesPerSecond,
    ),
  };
}

export function updateDownloadMetrics(
  previous: DownloadMetricState | undefined,
  downloadedBytes: number,
  totalBytes: number,
  nowMs: number,
): DownloadMetrics {
  if (!previous || downloadedBytes < previous.sampledBytes || totalBytes <= 0) {
    return result(
      { sampledAtMs: nowMs, sampledBytes: downloadedBytes },
      downloadedBytes,
      totalBytes,
    );
  }

  const elapsedMs = nowMs - previous.sampledAtMs;
  const downloadedSinceSample = downloadedBytes - previous.sampledBytes;
  if (elapsedMs < MIN_SAMPLE_DURATION_MS) {
    return result(previous, downloadedBytes, totalBytes);
  }
  if (downloadedSinceSample <= 0) {
    if (elapsedMs < STALLED_SAMPLE_DURATION_MS) {
      return result(previous, downloadedBytes, totalBytes);
    }
    return result(
      { sampledAtMs: nowMs, sampledBytes: downloadedBytes },
      downloadedBytes,
      totalBytes,
    );
  }

  // Retain only the samples around the trailing three-second window.
  // At a minimum interval of 750 ms this keeps at most four old readings.
  const history = [
    ...(previous.history ?? []),
    { sampledAtMs: previous.sampledAtMs, sampledBytes: previous.sampledBytes },
  ];
  const start = nowMs - WINDOW_MS;
  while (history.length > 1 && history[1].sampledAtMs <= start) history.shift();
  const first = history[0];
  const current = { sampledAtMs: nowMs, sampledBytes: downloadedBytes };
  const next = history[1] ?? current;
  const elapsed = Math.min(WINDOW_MS, nowMs - first.sampledAtMs);
  const fraction =
    Math.max(0, start - first.sampledAtMs) /
    (next.sampledAtMs - first.sampledAtMs);
  const offset =
    first.sampledBytes + fraction * (next.sampledBytes - first.sampledBytes);
  const bytesPerSecond = ((downloadedBytes - offset) * 1000) / elapsed;
  return result(
    { ...current, history, bytesPerSecond },
    downloadedBytes,
    totalBytes,
  );
}

export function isTransferPhase(phase: string) {
  return (
    phase === 'downloading' ||
    phase === 'downloading_update' ||
    phase === 'full_fallback'
  );
}
