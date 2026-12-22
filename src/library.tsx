import { invoke } from '@tauri-apps/api/core';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import cartridges from './assets/cartridges.webp';
import './library.css';
import { AuthPanel, AuthUser } from './auth';
import { distributionErrorKey } from './distribution-errors';
import {
  type InstallationProgress,
  type InstalledGame,
  type UpdateAvailability,
  normalizeUninstallFailure,
  UninstallErrorCode,
  useInstallations,
} from './installation';

type LibraryOutlet = {
  id: string;
  slug: string | null;
  name: string;
  logoUrl: string | null;
};

export type LibraryGame = {
  libraryId: string;
  id: string;
  slug: string;
  title: string;
  description: string;
  developerName: string;
  bannerUrl: string | null;
  iconUrl: string | null;
  acquiredAt: string;
  outlet: LibraryOutlet | null;
  acquisitionLabel: string;
  acquisitionType?: 'OUTLET' | 'MANIFOLD_STORE' | 'GRANT' | 'UNKNOWN';
  status: 'ACTIVE' | 'ONLY_DISPLAY' | 'INACTIVE' | 'PRIVATE';
  purchaseMode: 'PLATFORM' | 'STEAM_ONLY' | 'UNAVAILABLE';
};

type LibraryCatalog = {
  games: LibraryGame[];
  total: number;
  attributionWarning?: string;
};

function libraryDiagnostic(value: unknown) {
  return typeof value === 'string' &&
    /^(LIBRARY|PURCHASES|STORES)_(CLIENT|CONFIG|CONNECTION|FORMAT|NO_USABLE_GAMES|HTTP_[1-5]\d{2})$/.test(
      value,
    )
    ? value
    : null;
}

type LibraryPageProps = {
  user: AuthUser | null;
  onAuthenticated: (user: AuthUser) => void;
  onSessionExpired: () => void;
};

function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function canInstall(game: LibraryGame) {
  return game.status === 'ACTIVE' && game.purchaseMode === 'PLATFORM';
}

const filters = ['all', 'installed', 'installable', 'updates'] as const;
const sorts = ['recent', 'az', 'za'] as const;

const icons = {
  search: (
    <>
      <circle cx="10" cy="10" r="6.75" />
      <path d="m15 15 6 6" />
    </>
  ),
  refresh: (
    <path d="M20.5 10A8.5 8.5 0 0 0 6 5.8L3.5 8.5M3.5 3v5.5H9m-5.5 5.5A8.5 8.5 0 0 0 18 18.2l2.5-2.7m0 5.5v-5.5H15" />
  ),
  list: <path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5" />,
  grid: <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />,
  filter: <path d="M2 5h20M5 12h14M9 19h6" />,
  down: <path d="m6 9 6 6 6-6" />,
  remove: <path d="M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7" />,
  play: (
    <path
      fill="currentColor"
      stroke="none"
      d="M6 4q0-2 2-1l13 8q1.5 1 0 2L8 21q-2 1-2-1z"
    />
  ),
};

function LibraryIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name]}
    </svg>
  );
}

function uninstallErrorKey(code: UninstallErrorCode) {
  switch (code) {
    case 'GAME_RUNNING':
      return 'library.uninstallGameRunning';
    case 'INSTALLATION_ACTIVE':
      return 'library.uninstallInstallationActive';
    case 'UNSAFE_INSTALLATION_PATH':
      return 'library.uninstallUnsafePath';
    case 'LOCAL_STATE_ERROR':
      return 'library.uninstallLocalStateError';
    case 'FILESYSTEM_ERROR':
      return 'library.uninstallFilesystemError';
    case 'NOT_INSTALLED':
      return 'library.uninstallNotInstalled';
    default:
      return 'library.uninstallFailed';
  }
}

export function LibraryPage({
  user,
  onAuthenticated,
  onSessionExpired,
}: LibraryPageProps) {
  const { t, i18n } = useTranslation();
  const {
    adapter,
    availableUpdates,
    checkForUpdates,
    install,
    installed,
    launch,
    playing,
    progress,
    uninstall,
    update,
  } = useInstallations();
  const [catalog, setCatalog] = useState<LibraryCatalog | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]>('all');
  const [sort, setSort] = useState<(typeof sorts)[number]>('recent');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const searchInput = useRef<HTMLInputElement>(null);
  const uninstallTrigger = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(Boolean(user));
  const [loadError, setLoadError] = useState<string | null>(null);
  const warning = libraryDiagnostic(catalog?.attributionWarning);
  const [version, setVersion] = useState(0);
  const [launchingSlug, setLaunchingSlug] = useState<string | null>(null);
  const [launchErrors, setLaunchErrors] = useState<Record<string, boolean>>({});
  const [uninstallTarget, setUninstallTarget] = useState<LibraryGame | null>(
    null,
  );
  const [uninstallingSlug, setUninstallingSlug] = useState<string | null>(null);
  const [uninstallError, setUninstallError] =
    useState<UninstallErrorCode | null>(null);
  const [uninstallSuccess, setUninstallSuccess] = useState<string | null>(null);
  const cancelUninstallRef = useRef<HTMLButtonElement>(null);
  const uninstallDialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!uninstallTarget) return;
    cancelUninstallRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !uninstallingSlug) {
        setUninstallTarget(null);
        setUninstallError(null);
      }
      if (event.key === 'Tab') {
        const buttons = Array.from(
          uninstallDialogRef.current?.querySelectorAll<HTMLButtonElement>(
            'button:not(:disabled)',
          ) ?? [],
        );
        if (buttons.length === 0) return;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [uninstallTarget, uninstallingSlug]);

  useEffect(() => {
    if (!user) {
      setCatalog(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    invoke<LibraryCatalog>('list_library')
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        const message = typeof reason === 'string' ? reason : '';
        setCatalog(null);
        setLoadError(libraryDiagnostic(reason) ?? 'LIBRARY_ERROR');
        if (
          message === 'LIBRARY_HTTP_401' ||
          /session|permission|forbidden|unauthorized/i.test(message)
        ) {
          onSessionExpired();
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onSessionExpired, user, version]);

  const [checks, setChecks] = useState<{
    catalog: typeof catalog;
    installed: typeof installed;
    results: Map<LibraryGame, boolean>;
  }>();
  const availability =
    checks && checks.catalog === catalog && checks.installed === installed
      ? checks.results
      : undefined;

  useEffect(() => {
    let active = true;
    const pending =
      catalog?.games.filter(
        (game) =>
          canInstall(game) && installed[game.slug]?.status !== 'INSTALLED',
      ) ?? [];
    const results = new Map<LibraryGame, boolean>();
    async function checkNext() {
      while (active) {
        const game = pending.shift();
        if (!game) return;
        const available = await adapter.latest(game.slug).then(
          () => true,
          () => false,
        );
        if (!active) return;
        results.set(game, available);
        setChecks({ catalog, installed, results: new Map(results) });
      }
    }
    for (let i = 0; i < 4; i++) void checkNext();
    return () => {
      active = false;
    };
  }, [adapter, catalog, installed]);

  const sortedGames = useMemo(() => {
    if (!catalog?.games.length) return [];
    const formatDate = new Intl.DateTimeFormat(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const rows = catalog.games.map((game) => {
      const time = Date.parse(game.acquiredAt);
      return {
        game,
        search: normalizeSearch(
          [game.title, game.developerName, game.outlet?.name].join(' '),
        ),
        date: Number.isNaN(time) ? null : formatDate.format(time),
        time: Number.isNaN(time) ? -Infinity : time,
      };
    });
    if (sort === 'recent')
      return rows.sort((a, b) => (b.time === a.time ? 0 : b.time - a.time));
    const compareNames = new Intl.Collator(i18n.language, {
      numeric: true,
      sensitivity: 'base',
    });
    return rows.sort((a, b) => {
      const byTitle = compareNames.compare(a.game.title, b.game.title);
      return sort === 'az' ? byTitle : -byTitle;
    });
  }, [catalog, sort, i18n.language]);

  const games = useMemo(() => {
    const term = normalizeSearch(query.trim());
    if (!term && filter === 'all') return sortedGames;
    return sortedGames.filter(({ game, search }) => {
      if (!search.includes(term)) return false;
      switch (filter) {
        case 'installed':
          return Boolean(installed[game.slug]);
        case 'installable':
          return !installed[game.slug] && availability?.get(game);
        case 'updates':
          return Boolean(availableUpdates[game.slug]) && canInstall(game);
        default:
          return true;
      }
    });
  }, [sortedGames, query, filter, installed, availability, availableUpdates]);

  function refreshLibrary() {
    setVersion((value) => value + 1);
    // InstallationProvider already checks on startup and when installations change.
    const slugs = (catalog?.games ?? [])
      .filter(
        (game) =>
          canInstall(game) && installed[game.slug]?.status === 'INSTALLED',
      )
      .map((game) => game.slug);
    if (slugs.length) void checkForUpdates(slugs);
  }

  function clearFilters() {
    setQuery('');
    setFilter('all');
    searchInput.current?.focus();
  }

  const askToUninstall = useCallback(
    (game: LibraryGame, trigger: HTMLButtonElement) => {
      uninstallTrigger.current = trigger;
      setUninstallError(null);
      setUninstallSuccess(null);
      setUninstallTarget(game);
    },
    [],
  );

  useEffect(() => {
    if (uninstallTarget || !uninstallTrigger.current) return;
    const trigger = uninstallTrigger.current;
    uninstallTrigger.current = null;
    if (trigger.isConnected) trigger.focus();
    else searchInput.current?.focus();
  }, [uninstallTarget]);

  const handleGameAction = useCallback(
    async (game: LibraryGame) => {
      if (!canInstall(game)) return;
      const installation = installed[game.slug];
      const needsRepair = installation?.status === 'REPAIR_NEEDED';
      const updateInfo = availableUpdates[game.slug];
      if (playing[game.slug]) return;
      setLaunchErrors((current) =>
        current[game.slug] ? { ...current, [game.slug]: false } : current,
      );
      if (installation && !needsRepair && !updateInfo) {
        setLaunchingSlug(game.slug);
        try {
          await launch(game.slug);
        } catch {
          setLaunchErrors((current) => ({ ...current, [game.slug]: true }));
        } finally {
          setLaunchingSlug(null);
        }
        return;
      }
      if (installation && updateInfo && !needsRepair) {
        await update(game.slug, game.title, game.bannerUrl || game.iconUrl);
      } else {
        if (!availability?.get(game)) return;
        await install(game.slug, game.title, game.bannerUrl || game.iconUrl);
      }
    },
    [
      installed,
      availability,
      availableUpdates,
      playing,
      launch,
      update,
      install,
    ],
  );

  if (!user) return <AuthPanel onAuthenticated={onAuthenticated} />;
  async function confirmUninstall() {
    if (!uninstallTarget) return;
    setUninstallError(null);
    setUninstallSuccess(null);
    setUninstallingSlug(uninstallTarget.slug);
    try {
      await uninstall(uninstallTarget.slug);
      setUninstallSuccess(
        t('library.uninstallSuccess', { title: uninstallTarget.title }),
      );
      setUninstallTarget(null);
    } catch (reason) {
      setUninstallError(normalizeUninstallFailure(reason).code);
    } finally {
      setUninstallingSlug(null);
    }
  }

  return (
    <>
      <section className="library-page" aria-labelledby="library-title">
        {uninstallSuccess && (
          <p className="library-notice" role="status">
            {uninstallSuccess}
          </p>
        )}
        <header className="library-header">
          <div>
            <h1 id="library-title">{t('library.title')}</h1>
            <div className="library-summary">
              <span
                role="status"
                title={t('library.signedIn', { username: user.username })}
              >
                {loading && !catalog
                  ? t('library.loading')
                  : t('common.games', { count: games.length })}
              </span>
              <button type="button" onClick={refreshLibrary} disabled={loading}>
                <LibraryIcon name="refresh" />
                {t('library.refresh')}
              </button>
            </div>
          </div>
          <img
            className="library-cartridges"
            src={cartridges}
            width="600"
            height="273"
            alt=""
          />
        </header>

        <div className="library-tools">
          <label className="library-search">
            <LibraryIcon name="search" />
            <input
              ref={searchInput}
              type="search"
              aria-label={t('library.searchLabel')}
              placeholder={t('library.searchPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="library-select">
            <LibraryIcon name="filter" />
            <select
              aria-label={t('library.filterLabel')}
              value={filter}
              onChange={(event) =>
                setFilter(event.target.value as typeof filter)
              }
            >
              {filters.map((option) => (
                <option key={option} value={option}>
                  {t(`library.filters.${option}`)}
                </option>
              ))}
            </select>
            <LibraryIcon name="down" />
          </label>
          <label className="library-select">
            <select
              aria-label={t('library.sortLabel')}
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
            >
              {sorts.map((option) => (
                <option key={option} value={option}>
                  {t(`library.sorts.${option}`)}
                </option>
              ))}
            </select>
            <LibraryIcon name="down" />
          </label>
          <div
            className="library-views"
            role="group"
            aria-label={t('library.viewLabel')}
          >
            {(['list', 'grid'] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-label={t(`library.${mode}`)}
                title={t(`library.${mode}`)}
                aria-pressed={view === mode}
                onClick={() => setView(mode)}
              >
                <LibraryIcon name={mode} />
              </button>
            ))}
          </div>
        </div>

        {warning && (
          <p className="library-notice" role="status">
            {t('library.attributionUnavailable')} ({warning})
          </p>
        )}
        {loading && !catalog ? (
          <div className="library-grid" aria-hidden="true">
            {[1, 2, 3].map((item) => (
              <div className="library-art skeleton" key={item} />
            ))}
          </div>
        ) : loadError ? (
          <div className="library-state" role="alert">
            <strong>{t('library.loadError')}</strong>
            <span>
              {t('library.unavailable')} ({loadError})
            </span>
            <button type="button" onClick={refreshLibrary}>
              {t('common.retry')}
            </button>
          </div>
        ) : catalog?.games.length === 0 ? (
          <div className="library-state">
            <strong>{t('library.emptyTitle')}</strong>
            <span>{t('library.emptyText')}</span>
            <Link to="/">{t('library.explore')}</Link>
          </div>
        ) : games.length === 0 ? (
          <div className="library-state">
            <strong>
              {filter === 'all'
                ? t('library.noResults', { query })
                : t('library.noMatches')}
            </strong>
            <button type="button" onClick={clearFilters}>
              {t('library.clearFilters')}
            </button>
          </div>
        ) : (
          <div className={view === 'list' ? 'library-list' : 'library-grid'}>
            {games.map(({ game, date }) => (
              <LibraryItem
                key={game.libraryId}
                available={availability?.get(game)}
                game={game}
                date={date}
                job={progress[game.slug]}
                installation={installed[game.slug]}
                updateInfo={availableUpdates[game.slug]}
                isLaunching={launchingSlug === game.slug}
                isPlaying={Boolean(playing[game.slug])}
                isUninstalling={uninstallingSlug === game.slug}
                launchFailed={Boolean(launchErrors[game.slug])}
                onAction={handleGameAction}
                onUninstall={askToUninstall}
              />
            ))}
          </div>
        )}
      </section>
      {uninstallTarget && (
        <div className="dialog-backdrop">
          <div
            aria-describedby="uninstall-description"
            aria-labelledby="uninstall-title"
            aria-modal="true"
            className="confirmation-dialog"
            ref={uninstallDialogRef}
            role="dialog"
          >
            <span className="eyebrow">{t('library.uninstallEyebrow')}</span>
            <h2 id="uninstall-title">
              {t('library.uninstallTitle', { title: uninstallTarget.title })}
            </h2>
            <p id="uninstall-description">
              {t('library.uninstallDescription')}
            </p>
            <p className="confirmation-note">{t('library.uninstallKeeps')}</p>
            {uninstallError && (
              <p className="install-error" role="alert">
                {t(uninstallErrorKey(uninstallError))}
              </p>
            )}
            <div className="dialog-actions">
              <button
                className="secondary-action"
                disabled={Boolean(uninstallingSlug)}
                onClick={() => {
                  setUninstallTarget(null);
                  setUninstallError(null);
                }}
                ref={cancelUninstallRef}
              >
                {t('common.cancel')}
              </button>
              <button
                className="danger-action"
                disabled={Boolean(uninstallingSlug)}
                onClick={() => void confirmUninstall()}
              >
                {uninstallingSlug
                  ? t('library.uninstalling')
                  : t('library.confirmUninstall')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type LibraryItemProps = {
  available: boolean | undefined;
  game: LibraryGame;
  date: string | null;
  job?: InstallationProgress;
  installation?: InstalledGame;
  updateInfo?: UpdateAvailability;
  isLaunching: boolean;
  isPlaying: boolean;
  isUninstalling: boolean;
  launchFailed: boolean;
  onAction: (game: LibraryGame) => void;
  onUninstall: (game: LibraryGame, trigger: HTMLButtonElement) => void;
};

const LibraryItem = memo(function LibraryItem({
  available,
  game,
  date,
  job,
  installation,
  updateInfo,
  isLaunching,
  isPlaying,
  isUninstalling,
  launchFailed,
  onAction,
  onUninstall,
}: LibraryItemProps) {
  const { t, i18n } = useTranslation();
  const [failedArt, setFailedArt] = useState<string>();
  const cover = game.bannerUrl || game.iconUrl;
  const needsRepair = installation?.status === 'REPAIR_NEEDED';
  const isLocallyInstallable = canInstall(game);
  const isBusy =
    job &&
    job.phase !== 'failed' &&
    job.phase !== 'cancelled' &&
    job.phase !== 'installed';
  const blocked = (!installation || needsRepair) && !available;
  const actionKey = !isLocallyInstallable
    ? 'library.localInstallUnavailable'
    : isBusy && job
      ? `downloads.${job.phase}`
      : blocked
        ? available === false
          ? 'library.releaseUnavailable'
          : 'library.checkingRelease'
        : isPlaying
          ? 'library.playing'
          : isLaunching
            ? 'library.launching'
            : needsRepair
              ? 'library.repair'
              : updateInfo
                ? 'library.update'
                : installation
                  ? 'library.play'
                  : job?.phase === 'failed'
                    ? 'library.retryInstall'
                    : 'library.install';
  const percent =
    isBusy && job
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (job.downloadedBytes / Math.max(job.totalBytes, 1)) * 100,
            ),
          ),
        )
      : null;
  const status =
    percent !== null
      ? `${percent}%`
      : needsRepair
        ? t('library.repairNeeded')
        : installation
          ? `v${installation.version}`
          : null;
  const installFeedbackId = `install-feedback-${game.slug}`;
  const launchFeedbackId = `launch-feedback-${game.slug}`;

  const source = game.outlet
    ? t('library.acquiredVia', { outlet: game.outlet.name })
    : game.acquisitionType === 'GRANT'
      ? t('library.granted')
      : game.acquisitionType === 'MANIFOLD_STORE'
        ? t('library.acquiredStore')
        : t('library.acquiredManifold');
  const uninstallLabel = t(
    isUninstalling ? 'library.uninstalling' : 'library.uninstall',
  );
  return (
    <article
      className="library-card"
      aria-labelledby={`game-title-${game.libraryId}`}
    >
      <div className="library-art">
        {cover && failedArt !== cover ? (
          <img
            alt={t('library.artwork', { title: game.title })}
            src={cover}
            loading="lazy"
            decoding="async"
            onError={() => setFailedArt(cover)}
          />
        ) : (
          <span aria-hidden="true">{Array.from(game.title)[0]}</span>
        )}
      </div>
      <div className="library-identity">
        <h2 id={`game-title-${game.libraryId}`}>{game.title}</h2>
        <p>
          {game.developerName}
          {status && <strong className="library-status">{status}</strong>}
        </p>
      </div>
      <div className="library-meta">
        <span title={source}>{source}</span>
        {date && <time dateTime={game.acquiredAt}>{date}</time>}
      </div>
      <div className="library-actions">
        <button
          type="button"
          className={
            actionKey === 'library.install'
              ? 'library-install'
              : 'library-action'
          }
          aria-describedby={
            [
              job?.phase === 'failed' && job.error ? installFeedbackId : null,
              launchFailed ? launchFeedbackId : null,
            ]
              .filter(Boolean)
              .join(' ') || undefined
          }
          disabled={
            blocked ||
            isBusy ||
            isLaunching ||
            isPlaying ||
            !isLocallyInstallable
          }
          onClick={() => onAction(game)}
        >
          {actionKey === 'library.play' && <LibraryIcon name="play" />}
          {t(actionKey)}
        </button>
        {installation && isLocallyInstallable && (
          <button
            type="button"
            className="uninstall-action"
            disabled={isBusy || isUninstalling}
            aria-label={uninstallLabel}
            title={uninstallLabel}
            onClick={(event) => onUninstall(game, event.currentTarget)}
          >
            <LibraryIcon name="remove" />
          </button>
        )}
      </div>
      {updateInfo && !isBusy && (
        <p className="update-summary">
          {t('library.updateAvailable', {
            version: updateInfo.targetVersion,
          })}
          {updateInfo.patchSizeBytes && (
            <span>
              {t('library.updatePatchDetails', {
                size: new Intl.NumberFormat(i18n.language, {
                  style: 'unit',
                  unit: 'megabyte',
                  maximumFractionDigits: 1,
                }).format(Number(updateInfo.patchSizeBytes) / 1024 / 1024),
                savings: updateInfo.savingsPercent ?? 0,
              })}
            </span>
          )}
        </p>
      )}

      {percent !== null && job && (
        <div
          className="library-progress"
          role="progressbar"
          aria-label={t('library.progressLabel', {
            title: game.title,
            phase: t(`downloads.${job.phase}`),
          })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span style={{ transform: `scaleX(${percent / 100})` }} />
        </div>
      )}
      {job?.phase === 'failed' && job.error && (
        <p className="install-error" id={installFeedbackId} role="alert">
          {t(distributionErrorKey(job.errorCode))}{' '}
          {t(
            job.retryable === false
              ? 'downloads.nonRetryableHelp'
              : 'downloads.failedHelp',
          )}
        </p>
      )}
      {launchFailed && (
        <p className="install-error" id={launchFeedbackId} role="alert">
          {t('errors.launchFailed')}
        </p>
      )}
    </article>
  );
});
