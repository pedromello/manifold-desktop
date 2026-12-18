import { memo, useEffect, useRef, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDownloadCharacters } from './character-preference';
import { DownloadCharacter } from './DownloadCharacter';
import cartridges from './assets/cartridges.webp';
import { distributionErrorKey } from './distribution-errors';
import { isTransferPhase } from './download-metrics';
import { type DownloadJob, useInstallations } from './installation';
import './downloads.css';

function humanBytes(value: number, format: Intl.NumberFormat) {
  if (value <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(
    Math.max(0, Math.floor(Math.log2(value) / 10)),
    units.length - 1,
  );
  return `${format.format(value / 1024 ** unit)} ${units[unit]}`;
}

function humanDuration(seconds: number, format: Intl.NumberFormat) {
  if (seconds < 60)
    return `${format.format(Math.max(1, Math.ceil(seconds)))} s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${format.format(minutes)} min`;
  const hours = format.format(Math.floor(minutes / 60));
  return minutes % 60
    ? `${hours} h ${format.format(minutes % 60)} min`
    : `${hours} h`;
}

const sections = ['active', 'queue', 'history'] as const;
type Section = (typeof sections)[number];

function groupFor(phase: DownloadJob['phase']): Section {
  switch (phase) {
    case 'queued':
      return 'queue';
    case 'installed':
    case 'cancelled':
    case 'failed':
      return 'history';
    default:
      return 'active';
  }
}

// A single pass per burst. A stalled transfer settles without a timer.
function TransferPulse({ bytes }: { bytes: number }) {
  const pulse = useRef<HTMLSpanElement>(null);
  const previous = useRef(bytes);
  const sweep = useRef<Animation | null>(null);
  useEffect(() => {
    const increased = bytes > previous.current;
    previous.current = bytes;
    if (
      !increased ||
      !pulse.current?.animate ||
      sweep.current?.playState === 'running' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    sweep.current = pulse.current.animate(
      [
        { transform: 'translateX(-100%)', opacity: 0 },
        { opacity: 0.95, offset: 0.28 },
        { opacity: 1, offset: 0.78 },
        { transform: 'translateX(195%)', opacity: 0 },
      ],
      { duration: 1150, easing: 'cubic-bezier(.33,.03,.24,1)' },
    );
  }, [bytes]);
  return <span className="transfer-pulse" ref={pulse} />;
}

function Transfer({
  job,
  format,
}: {
  job: DownloadJob;
  format: Intl.NumberFormat;
}) {
  const { t } = useTranslation();
  const characters = useDownloadCharacters();
  const transfer = isTransferPhase(job.phase);
  // Some native phases report 0/0 (unknown) or 1/1 (stage marker), not file sizes.
  const known =
    job.totalBytes > 0 &&
    job.phase !== 'installing' &&
    job.phase !== 'applying_update';
  const ratio = known
    ? Math.max(0, Math.min(1, job.downloadedBytes / job.totalBytes))
    : null;
  const percent =
    ratio === null
      ? undefined
      : ratio === 1
        ? 100
        : Math.min(99, Math.round(ratio * 100));
  const decorated =
    characters && transfer && ratio !== null && ratio > 0 && ratio < 1;
  const rate = transfer && job.bytesPerSecond;
  const remaining = transfer && job.estimatedSecondsRemaining;
  return (
    <>
      <div className="transfer-label">
        <span role="status">{t(`downloads.${job.phase}`)}</span>
        {percent !== undefined && <strong>{percent}%</strong>}
      </div>
      <div
        className="transfer-track"
        role="progressbar"
        aria-label={t('downloads.progressLabel', { title: job.title })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span
          className="transfer-fill"
          style={ratio === null ? undefined : { transform: `scaleX(${ratio})` }}
        >
          {decorated && <TransferPulse bytes={job.downloadedBytes} />}
        </span>
        {decorated && (
          <DownloadCharacter
            key={job.phase}
            ratio={ratio}
            rate={job.bytesPerSecond ?? 0}
            delivery={job.delivery}
            lastByteAt={job.lastByteAt}
          />
        )}
      </div>
      {known && transfer && (
        <div className="transfer-stats">
          <span>
            {t('downloads.bytes', {
              done: humanBytes(job.downloadedBytes, format),
              total: humanBytes(job.totalBytes, format),
            })}
          </span>
          {rate && rate > 0 ? (
            <span>
              {t('downloads.rate', { rate: humanBytes(rate, format) })}
            </span>
          ) : null}
          {remaining && remaining > 0 ? (
            <span>
              {t('downloads.remaining', {
                time: humanDuration(remaining, format),
              })}
            </span>
          ) : null}
        </div>
      )}
    </>
  );
}

type JobRowProps = {
  job: DownloadJob;
  format: Intl.NumberFormat;
  cancel: (slug: string) => Promise<void>;
  retry: (
    slug: string,
    title: string,
    artwork?: string | null,
  ) => Promise<void>;
};

const JobRow = memo(function JobRow({
  job,
  format,
  cancel,
  retry,
}: JobRowProps) {
  const { t } = useTranslation();
  const [cancelState, setCancelState] = useState<'idle' | 'pending' | 'error'>(
    'idle',
  );
  const [missingCover, setMissingCover] = useState(false);
  const section = groupFor(job.phase);
  const pending = cancelState === 'pending';
  const failed = job.phase === 'failed';
  const cancelled = job.phase === 'cancelled';
  const update = job.operation === 'update';
  const titleId = `download-title-${job.gameSlug}`;

  async function cancelJob() {
    setCancelState('pending');
    try {
      await cancel(job.gameSlug);
    } catch {
      setCancelState('error');
    }
  }

  return (
    <article aria-labelledby={titleId} className="download-item">
      <div className="download-cover" aria-hidden="true">
        {job.artwork && !missingCover ? (
          <img
            alt=""
            src={job.artwork}
            loading="lazy"
            decoding="async"
            onError={() => setMissingCover(true)}
          />
        ) : (
          <span>{Array.from(job.title)[0]}</span>
        )}
      </div>
      <div className="download-details">
        <div className="download-title">
          <h3 id={titleId}>{job.title}</h3>
          {job.version && <span>v{job.version}</span>}
        </div>
        {section === 'active' ? (
          <Transfer job={job} format={format} />
        ) : section === 'queue' ? (
          <p>{t(update ? 'downloads.updateJob' : 'downloads.installJob')}</p>
        ) : failed ? (
          <div role="alert" className="download-failure">
            <span>{t(distributionErrorKey(job.errorCode))}</span>
            {job.retryable === false && (
              <p>{t('downloads.nonRetryableHelp')}</p>
            )}
          </div>
        ) : (
          <p role="status" className={cancelled ? '' : 'download-ready'}>
            {!cancelled && (
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m3 10 4.5 4.5L17 5" />
              </svg>
            )}
            {t(`downloads.${job.phase}`)}
          </p>
        )}
        {cancelState === 'error' && (
          <p className="download-failure" role="alert">
            {t('downloads.cancelError')}
          </p>
        )}
      </div>
      {section !== 'history' ? (
        <button
          type="button"
          className="download-cancel"
          disabled={pending}
          aria-describedby={titleId}
          aria-label={t(pending ? 'downloads.cancelling' : 'downloads.cancel')}
          title={t('downloads.cancel')}
          onClick={() => void cancelJob()}
        >
          {pending ? t('downloads.cancelling') : t('common.cancel')}
        </button>
      ) : cancelled || (failed && job.retryable !== false) ? (
        <button
          type="button"
          className="download-retry"
          aria-describedby={titleId}
          onClick={() => void retry(job.gameSlug, job.title, job.artwork)}
        >
          {t('downloads.retry')}
        </button>
      ) : null}
    </article>
  );
});

export function DownloadsPage() {
  const { t, i18n } = useTranslation();
  const { progress, cancel, install, update } = useInstallations();
  const format = useMemo(
    () => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }),
    [i18n.language],
  );
  const groups: Record<Section, DownloadJob[]> = {
    active: [],
    queue: [],
    history: [],
  };
  const jobs = Object.values(progress);
  for (const job of jobs) groups[groupFor(job.phase)].push(job);

  return (
    <section className="downloads-page" aria-labelledby="downloads-title">
      <header className="downloads-header">
        <h1 id="downloads-title">{t('downloads.title')}</h1>
        {jobs.length > 0 && (
          <Link to="/library">
            {t('downloads.goLibrary')}
            <svg
              aria-hidden="true"
              width="17"
              height="17"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 10h14m-6-6 6 6-6 6" />
            </svg>
          </Link>
        )}
      </header>
      {jobs.length === 0 ? (
        <div className="downloads-empty">
          <img src={cartridges} width="156" height="71" alt="" />
          <h2>{t('downloads.empty')}</h2>
          <p>{t('downloads.emptyHelp')}</p>
          <Link to="/library">{t('downloads.goLibrary')}</Link>
        </div>
      ) : (
        sections.map(
          (section) =>
            groups[section].length > 0 && (
              <section
                key={section}
                className={`download-group downloads-${section}`}
                aria-labelledby={`downloads-${section}`}
              >
                <h2 id={`downloads-${section}`}>
                  {t(`downloads.groups.${section}`)}{' '}
                  <span>{groups[section].length}</span>
                </h2>
                {groups[section].map((job) => (
                  <JobRow
                    key={job.gameSlug}
                    job={job}
                    format={format}
                    cancel={cancel}
                    retry={job.operation === 'update' ? update : install}
                  />
                ))}
              </section>
            ),
        )
      )}
    </section>
  );
}
