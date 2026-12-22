import { type Delivery, updateDelivery } from './delivery';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DownloadMetricState,
  isTransferPhase,
  updateDownloadMetrics,
} from './download-metrics';
import {
  DistributionAdapter,
  DistributionPlan,
  productionDistributionAdapter,
} from './distribution';
import {
  DistributionErrorCode,
  normalizeDistributionFailure,
} from './distribution-errors';
import type { ReleaseSummary } from './contracts/desktop-v1';
import { installWithAuthorizationRefresh } from './installation-retry';

export type InstallationPhase =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'installing'
  | 'preparing_update'
  | 'downloading_update'
  | 'applying_update'
  | 'verifying_update'
  | 'full_fallback'
  | 'installed'
  | 'failed'
  | 'cancelled';

export type InstallationProgress = {
  gameSlug: string;
  title: string;
  phase: InstallationPhase;
  downloadedBytes: number;
  totalBytes: number;
  version: string | null;
  error: string | null;
  errorCode?: DistributionErrorCode;
  retryable?: boolean;
  bytesPerSecond?: number;
  estimatedSecondsRemaining?: number;
};

type TransferState = {
  delivery: Delivery;
  lastByteAt: number;
};

// Presentation data only, never passed to a native command.
export type DownloadJob = InstallationProgress &
  Partial<TransferState> & {
    artwork?: string | null;
    operation?: 'install' | 'update';
  };
type StartDownload = (
  gameSlug: string,
  title: string,
  artwork?: string | null,
) => Promise<void>;

type GameProcessState = {
  gameSlug: string;
  running: boolean;
};

export type UpdateAvailability = {
  targetVersion: string;
  targetReleaseId: string;
  strategy: 'PATCH' | 'FULL';
  patchSizeBytes?: string;
  fullSizeBytes: string;
  savingsPercent?: number;
};

export type InstalledGame = {
  gameSlug: string;
  title: string;
  version: string;
  releaseId: string;
  releaseNumber: number;
  artifactId: string;
  installedSizeBytes: string;
  installDirectory: string;
  entrypoint: string;
  installedAt: string;
  status: 'INSTALLED' | 'REPAIR_NEEDED';
};

export type InstallationPreferences = {
  installDirectory: string | null;
  defaultInstallDirectory: string;
};

export type UninstallErrorCode =
  | 'GAME_RUNNING'
  | 'INSTALLATION_ACTIVE'
  | 'NOT_INSTALLED'
  | 'UNSAFE_INSTALLATION_PATH'
  | 'LOCAL_STATE_ERROR'
  | 'FILESYSTEM_ERROR'
  | 'UNINSTALL_FAILED';

export type UninstallFailure = {
  code: UninstallErrorCode;
  message: string;
  retryable: boolean;
};

export function normalizeUninstallFailure(reason: unknown): UninstallFailure {
  if (reason && typeof reason === 'object') {
    const value = reason as Record<string, unknown>;
    if (typeof value.code === 'string') {
      return {
        code: value.code as UninstallErrorCode,
        message:
          typeof value.message === 'string'
            ? value.message
            : 'uninstall failed',
        retryable: value.retryable !== false,
      };
    }
  }
  return {
    code: 'UNINSTALL_FAILED',
    message: typeof reason === 'string' ? reason : 'uninstall failed',
    retryable: true,
  };
}

type InstallationContextValue = {
  adapter: DistributionAdapter;
  progress: Record<string, DownloadJob>;
  installed: Record<string, InstalledGame>;
  playing: Record<string, boolean>;
  availableUpdates: Record<string, UpdateAvailability>;
  install: StartDownload;
  update: StartDownload;
  cancel: (gameSlug: string) => Promise<void>;
  launch: (gameSlug: string) => Promise<void>;
  uninstall: (gameSlug: string) => Promise<void>;
  refresh: () => Promise<void>;
  checkForUpdates: (gameSlugs: string[]) => Promise<void>;
};

const InstallationContext = createContext<InstallationContextValue | null>(
  null,
);

export function isUpdateAvailable(
  current: InstalledGame,
  release: ReleaseSummary,
) {
  return (
    current.status === 'INSTALLED' &&
    release.id !== current.releaseId &&
    release.release_number > current.releaseNumber
  );
}

export function InstallationProvider({
  children,
  adapter = productionDistributionAdapter,
}: PropsWithChildren<{ adapter?: DistributionAdapter }>) {
  const [progress, setProgress] = useState<Record<string, DownloadJob>>({});
  const [installed, setInstalled] = useState<Record<string, InstalledGame>>({});
  const [playing, setPlaying] = useState<Record<string, boolean>>({});
  const [availableUpdates, setAvailableUpdates] = useState<
    Record<string, UpdateAvailability>
  >({});
  const downloadMetrics = useRef<
    Record<
      string,
      DownloadMetricState &
        TransferState & { phase: InstallationPhase; bytes: number }
    >
  >({});
  const pendingCommands = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    try {
      const games = await invoke<InstalledGame[]>('list_installations');
      setInstalled(
        Object.fromEntries(games.map((game) => [game.gameSlug, game])),
      );
    } catch {
      setInstalled({});
    }
  }, []);

  const refreshPlaying = useCallback(async () => {
    try {
      const gameSlugs = await invoke<string[]>('list_running_games');
      setPlaying(
        Object.fromEntries(gameSlugs.map((gameSlug) => [gameSlug, true])),
      );
    } catch {
      setPlaying({});
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshPlaying();
    let active = true;
    const disposers: Array<() => void> = [];
    void listen<InstallationProgress>('installation-progress', (event) => {
      if (!active) return;
      const update = event.payload;
      const { gameSlug, phase } = update;
      let measured: Pick<
        DownloadJob,
        | 'bytesPerSecond'
        | 'estimatedSecondsRemaining'
        | 'delivery'
        | 'lastByteAt'
      > = {};
      if (isTransferPhase(phase)) {
        const prior = downloadMetrics.current[gameSlug];
        const previous =
          prior?.phase === phase && prior.bytes <= update.downloadedBytes
            ? prior
            : undefined;
        const now = performance.now();
        const advanced = !previous || update.downloadedBytes > previous.bytes;
        const resumed =
          previous && advanced && now - previous.lastByteAt >= 5000;
        const metrics = updateDownloadMetrics(
          resumed ? undefined : previous,
          update.downloadedBytes,
          update.totalBytes,
          now,
        );
        const lastByteAt = advanced ? now : previous.lastByteAt;
        const delivery = advanced
          ? updateDelivery(
              resumed ? undefined : previous?.delivery,
              metrics.bytesPerSecond,
              now,
            )
          : previous.delivery;
        downloadMetrics.current[gameSlug] = {
          ...metrics.state,
          phase,
          bytes: update.downloadedBytes,
          lastByteAt,
          delivery,
        };
        measured = {
          lastByteAt,
          delivery,
          bytesPerSecond: metrics.bytesPerSecond,
          estimatedSecondsRemaining: metrics.estimatedSecondsRemaining,
        };
      } else {
        delete downloadMetrics.current[gameSlug];
      }
      setProgress((current) => {
        const previous = current[gameSlug];
        return {
          ...current,
          [gameSlug]: {
            ...update,
            ...measured,
            artwork: previous?.artwork,
            operation: previous?.operation,
          },
        };
      });
      // Commands started here already refresh the registry after they succeed.
      if (phase === 'installed' && !pendingCommands.current.has(gameSlug))
        void refresh();
    })
      .then((unlisten) => {
        if (active) disposers.push(unlisten);
        else unlisten();
      })
      .catch(() => undefined);
    void listen<GameProcessState>('game-process-state', (event) => {
      if (!active) return;
      const update = event.payload;
      setPlaying((current) => {
        const next = { ...current };
        if (update.running) next[update.gameSlug] = true;
        else delete next[update.gameSlug];
        return next;
      });
    })
      .then((unlisten) => {
        if (active) disposers.push(unlisten);
        else unlisten();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      disposers.forEach((dispose) => dispose());
    };
  }, [refresh, refreshPlaying]);

  const install = useCallback(
    async (gameSlug: string, title: string, artwork?: string | null) => {
      pendingCommands.current.add(gameSlug);
      delete downloadMetrics.current[gameSlug];
      setProgress((current) => ({
        ...current,
        [gameSlug]: {
          gameSlug,
          title,
          phase: 'resolving',
          artwork,
          operation: 'install',
          downloadedBytes: 0,
          totalBytes: 0,
          version: null,
          error: null,
        },
      }));
      try {
        await installWithAuthorizationRefresh(
          adapter,
          gameSlug,
          title,
          (resolvedTitle, plan: DistributionPlan) =>
            invoke<InstalledGame>('install_game', {
              title: resolvedTitle,
              plan,
            }),
        );
        await refresh();
      } catch (reason) {
        const failure = normalizeDistributionFailure(reason);
        const cancelled = failure.message.toLowerCase().includes('cancelled');
        setProgress((current) => ({
          ...current,
          [gameSlug]: {
            ...(current[gameSlug] ?? {
              gameSlug,
              title,
              downloadedBytes: 0,
              totalBytes: 0,
              version: null,
            }),
            phase: cancelled ? 'cancelled' : 'failed',
            error: cancelled ? null : failure.message,
            errorCode: cancelled ? undefined : failure.code,
            retryable: cancelled ? undefined : failure.retryable,
          },
        }));
      } finally {
        pendingCommands.current.delete(gameSlug);
      }
    },
    [adapter, refresh],
  );

  const update = useCallback(
    async (gameSlug: string, title: string, artwork?: string | null) => {
      const current = installed[gameSlug];
      if (!current) return install(gameSlug, title, artwork);
      pendingCommands.current.add(gameSlug);
      delete downloadMetrics.current[gameSlug];
      setProgress((values) => ({
        ...values,
        [gameSlug]: {
          gameSlug,
          title,
          phase: 'preparing_update',
          artwork,
          operation: 'update',
          downloadedBytes: 0,
          totalBytes: 0,
          version: availableUpdates[gameSlug]?.targetVersion ?? null,
          error: null,
        },
      }));
      try {
        let updatePlan = await adapter.resolveUpdate(
          gameSlug,
          current.releaseId,
        );
        let plan = await adapter.prepareUpdate(updatePlan);
        try {
          await invoke<InstalledGame>('update_game', {
            title,
            plan,
            authorizationRefreshAttempted: false,
          });
        } catch (reason) {
          const failure = normalizeDistributionFailure(reason);
          if (
            failure.code !== 'DOWNLOAD_AUTHORIZATION_EXPIRED' &&
            failure.code !== 'DOWNLOAD_INTERRUPTED'
          ) {
            throw reason;
          }
          updatePlan = await adapter.resolveUpdate(gameSlug, current.releaseId);
          plan = await adapter.prepareUpdate(updatePlan);
          await invoke<InstalledGame>('update_game', {
            title,
            plan,
            authorizationRefreshAttempted: true,
          });
        }
        await refresh();
        setAvailableUpdates((values) => {
          const next = { ...values };
          delete next[gameSlug];
          return next;
        });
      } catch (reason) {
        const failure = normalizeDistributionFailure(reason);
        const cancelled = failure.message.toLowerCase().includes('cancelled');
        setProgress((values) => ({
          ...values,
          [gameSlug]: {
            ...(values[gameSlug] ?? {
              gameSlug,
              title,
              downloadedBytes: 0,
              totalBytes: 0,
              version: null,
            }),
            phase: cancelled ? 'cancelled' : 'failed',
            error: cancelled ? null : failure.message,
            errorCode: cancelled ? undefined : failure.code,
            retryable: cancelled ? undefined : failure.retryable,
          },
        }));
      } finally {
        pendingCommands.current.delete(gameSlug);
      }
    },
    [adapter, availableUpdates, install, installed, refresh],
  );

  const cancel = useCallback(async (gameSlug: string) => {
    await invoke('cancel_installation', { gameSlug });
  }, []);

  const launch = useCallback(
    async (gameSlug: string) => {
      await invoke('launch_game', { gameSlug });
      await refreshPlaying();
    },
    [refreshPlaying],
  );

  const uninstall = useCallback(async (gameSlug: string) => {
    await invoke('uninstall_game', { gameSlug });
    delete downloadMetrics.current[gameSlug];
    setInstalled((current) => {
      const next = { ...current };
      delete next[gameSlug];
      return next;
    });
    setAvailableUpdates((current) => {
      const next = { ...current };
      delete next[gameSlug];
      return next;
    });
    setProgress((current) => {
      const next = { ...current };
      delete next[gameSlug];
      return next;
    });
  }, []);

  const checkForUpdates = useCallback(
    async (gameSlugs: string[]) => {
      const updates: Record<string, UpdateAvailability> = {};
      await Promise.allSettled(
        gameSlugs.map(async (gameSlug) => {
          const current = installed[gameSlug];
          if (!current) return;
          const release = await adapter.latest(gameSlug);
          if (!isUpdateAvailable(current, release)) return;
          const plan = await adapter.resolveUpdate(gameSlug, current.releaseId);
          const patchSize =
            plan.strategy === 'PATCH' ? plan.patch.patch.size_bytes : undefined;
          const fullSize = plan.target.compressed_size_bytes;
          const savingsPercent = patchSize
            ? Math.max(
                0,
                Math.round((1 - Number(patchSize) / Number(fullSize)) * 100),
              )
            : undefined;
          updates[gameSlug] = {
            targetVersion: plan.target.version,
            targetReleaseId: plan.target.id,
            strategy: plan.strategy,
            patchSizeBytes: patchSize,
            fullSizeBytes: fullSize,
            savingsPercent,
          };
        }),
      );
      setAvailableUpdates(updates);
    },
    [adapter, installed],
  );

  useEffect(() => {
    const gameSlugs = Object.keys(installed).filter(
      (gameSlug) => installed[gameSlug]?.status === 'INSTALLED',
    );
    if (gameSlugs.length === 0) return;
    void checkForUpdates(gameSlugs);
    const timer = window.setInterval(
      () => void checkForUpdates(gameSlugs),
      15 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [checkForUpdates, installed]);

  const value = useMemo(
    () => ({
      adapter,
      progress,
      installed,
      playing,
      availableUpdates,
      install,
      update,
      cancel,
      launch,
      uninstall,
      refresh,
      checkForUpdates,
    }),
    [
      adapter,
      availableUpdates,
      cancel,
      checkForUpdates,
      install,
      installed,
      launch,
      playing,
      progress,
      refresh,
      update,
      uninstall,
    ],
  );
  return (
    <InstallationContext.Provider value={value}>
      {children}
    </InstallationContext.Provider>
  );
}

export function useInstallations() {
  const context = useContext(InstallationContext);
  if (!context)
    throw new Error(
      'useInstallations must be used inside InstallationProvider',
    );
  return context;
}
