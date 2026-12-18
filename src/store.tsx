import { invoke } from '@tauri-apps/api/core';
import {
  memo,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import './store.css';

type StoreDisplayPrice = {
  amount: string;
  baseAmount: string | null;
  currency: string;
  symbol: string;
};

type PurchaseMode = 'PLATFORM' | 'STEAM_ONLY' | 'UNAVAILABLE';

type ExternalOffer = {
  provider: 'STEAM';
  amount: string | null;
  originalAmount: string | null;
  discountPercent: number | null;
  currency: string | null;
  url: string;
  capturedAt: string | null;
};

type StoreGame = {
  id: string;
  slug: string;
  title: string;
  description: string;
  price: string | null;
  developerName: string;
  tags: string[];
  bannerUrl: string | null;
  iconUrl: string | null;
  displayPrice: StoreDisplayPrice | null;
  discountLabel: string | null;
  reviewScore: string | null;
  status: 'ACTIVE' | 'ONLY_DISPLAY' | 'INACTIVE' | 'PRIVATE';
  ownershipStatus: 'UNCLAIMED' | 'CLAIMED';
  purchaseMode: PurchaseMode;
  externalOffer: ExternalOffer | null;
};

type StoreCatalog = {
  games: StoreGame[];
  pagination: { page: number; limit: number; total: number; pages: number };
  currency: string;
};

type GameProps = { game: StoreGame; currency: string };

function money(
  amount: string,
  currency: string | null,
  locale: string,
  symbol?: string,
) {
  if (!currency) return amount;
  try {
    const formatted = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    });
    if (!symbol) return formatted.format(Number(amount));
    // Keep the symbol provided by the catalog, with local decimal separators.
    return (
      symbol +
      ' ' +
      formatted
        .formatToParts(Number(amount))
        .filter((part) => part.type !== 'currency' && part.type !== 'literal')
        .map((part) => part.value)
        .join('')
    );
  } catch {
    return (symbol || currency) + ' ' + amount;
  }
}

function Price({ game, currency }: GameProps) {
  const { t, i18n } = useTranslation();
  const steam = game.purchaseMode === 'STEAM_ONLY';
  const offer = steam ? game.externalOffer : null;
  const local = game.purchaseMode === 'PLATFORM' ? game.displayPrice : null;
  const amount = steam ? offer?.amount : (local?.amount ?? game.price);
  if (
    (!steam && game.purchaseMode !== 'PLATFORM') ||
    !amount?.trim() ||
    !Number.isFinite(Number(amount))
  ) {
    return (
      <span className="store-unpriced">
        {t(
          steam
            ? 'store.steamPriceUnavailable'
            : game.purchaseMode === 'UNAVAILABLE'
              ? 'store.catalogOnly'
              : 'store.priceUnavailable',
        )}
      </span>
    );
  }
  const format = (value: string) =>
    money(
      value,
      steam ? (offer?.currency ?? null) : local?.currency || currency,
      i18n.language,
      local?.symbol,
    );
  const base = steam ? offer?.originalAmount : local?.baseAmount;
  const reduced = base && Number(base) > Number(amount);
  const badge = steam
    ? reduced && offer?.discountPercent
      ? `-${offer.discountPercent}%`
      : null
    : game.discountLabel;
  return (
    <span className="store-price">
      {badge && <span className="store-discount">{badge}</span>}
      {reduced && <s>{format(base)}</s>}
      <strong>
        {!steam && Number(amount) === 0 ? t('common.free') : format(amount)}
      </strong>
    </span>
  );
}

function SteamLink({ game }: { game: StoreGame }) {
  const { t } = useTranslation();
  if (game.purchaseMode !== 'STEAM_ONLY' || !game.externalOffer) return null;
  return (
    <a
      className="store-external"
      href={game.externalOffer.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {t('store.viewOnSteam')}
      <svg
        aria-hidden="true"
        width="15"
        height="15"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 16 16 4M5 4h11v11" />
      </svg>
    </a>
  );
}

function Artwork({ game, lazy = false }: { game: StoreGame; lazy?: boolean }) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [game.bannerUrl, game.iconUrl].find(
    (url) => url && !failed.includes(url),
  );
  return (
    <div aria-hidden="true" className="store-art">
      {src ? (
        <img
          className={src === game.bannerUrl ? '' : 'store-icon'}
          src={src}
          alt=""
          decoding="async"
          loading={lazy ? 'lazy' : 'eager'}
          onError={() => setFailed((previous) => [...previous, src])}
        />
      ) : (
        <span>{Array.from(game.title)[0]}</span>
      )}
    </div>
  );
}

function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={back ? 'M17 10H3m6-6-6 6 6 6' : 'M3 10h14m-6-6 6 6-6 6'} />
    </svg>
  );
}

function Cross() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="m5 5 10 10M15 5 5 15" />
    </svg>
  );
}

function StoreSearch({
  submitted,
  search,
  draft,
  setDraft,
}: {
  submitted: string;
  search: (term: string) => void;
  draft: string;
  setDraft: (s: string) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    setDraft('');
    search('');
    input.current?.focus();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setDraft(draft.trim());
    search(draft.trim());
  }
  return (
    <form className="store-search" role="search" onSubmit={submit}>
      <button
        type="submit"
        title={t('common.search')}
        aria-label={t('common.search')}
      >
        <svg
          aria-hidden="true"
          width="19"
          height="19"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        >
          <circle cx="8.6" cy="8.6" r="6.1" />
          <path d="m13.3 13.3 4.2 4.2" />
        </svg>
      </button>
      <input
        ref={input}
        type="search"
        aria-label={t('store.searchLabel')}
        placeholder={t('store.searchPlaceholder')}
        maxLength={80}
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            clear();
          }
        }}
      />
      {(draft || submitted) && (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          title={t('common.clearSearch')}
          onClick={clear}
        >
          <Cross />
        </button>
      )}
    </form>
  );
}

type EntryProps = GameProps & { onShow: () => void };

function Spotlight({ game, currency, onShow }: EntryProps) {
  const { t } = useTranslation();
  return (
    <section className="store-spotlight" aria-label={t('store.featuredLabel')}>
      <Artwork game={game} />
      <div className="store-intro">
        <span className="store-featured-label">{t('store.featured')}</span>
        <h2>{game.title}</h2>
        <p className="store-byline">{game.developerName}</p>
        {game.description && (
          <p className="store-summary">{game.description}</p>
        )}
        <div className="store-offer">
          <Price game={game} currency={currency} />
          <SteamLink game={game} />
        </div>
        <button
          type="button"
          className="store-action"
          onClick={onShow}
          aria-label={t('store.detailsFor', { title: game.title })}
        >
          {t('store.details')}
          <Arrow />
        </button>
      </div>
    </section>
  );
}

function GameCard({ game, currency, onShow }: EntryProps) {
  const { t } = useTranslation();
  return (
    <article className="store-item">
      <Artwork game={game} lazy />
      <h3>
        <button
          type="button"
          onClick={onShow}
          aria-label={t('store.detailsFor', { title: game.title })}
        >
          <span>{game.title}</span>
        </button>
      </h3>
      <p className="store-byline">{game.developerName}</p>
      <Price game={game} currency={currency} />
      <SteamLink game={game} />
    </article>
  );
}

function GameDetails({
  catalog,
  index,
  onClose,
}: {
  catalog: StoreCatalog;
  index: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(index);
  const game = catalog.games[current];
  const count = catalog.games.length;
  function step(direction: number) {
    setCurrent((value) => (value + direction + count) % count);
    if (body.current) body.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="game-name"
      className="store-details"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (count < 2 || e.altKey || e.metaKey || e.ctrlKey) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          step(e.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <div className="store-details-panel">
        <button
          className="store-dismiss"
          type="button"
          aria-label={t('store.close')}
          onClick={onClose}
        >
          <Cross />
        </button>
        <div className="store-details-body" ref={body} tabIndex={0}>
          <div className="store-detail-game" key={game.id}>
            <Artwork game={game} />
            <div className="store-details-copy">
              <div className="store-details-title">
                <div>
                  <h2 id="game-name" aria-live="polite">
                    {game.title}
                  </h2>
                  <p className="store-byline">{game.developerName}</p>
                </div>
                <div className="store-availability">
                  <Price game={game} currency={catalog.currency} />
                  {game.purchaseMode === 'PLATFORM' && (
                    <span>{t('store.available')}</span>
                  )}
                  <SteamLink game={game} />
                </div>
              </div>
              {game.description && (
                <p className="store-description">{game.description}</p>
              )}
              {game.tags.length > 0 && (
                <ul className="store-tags" aria-label={t('store.tags')}>
                  {Array.from(new Set(game.tags)).map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
        {count > 1 && (
          <div className="store-stepper">
            <button type="button" onClick={() => step(-1)}>
              <Arrow back />
              {t('store.previous')}
            </button>
            <span aria-live="polite">
              {t('store.position', { position: current + 1, total: count })}
            </span>
            <button type="button" onClick={() => step(1)}>
              {t('store.next')}
              <Arrow />
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

const Catalog = memo(function Catalog({
  catalog,
  query,
}: {
  catalog: StoreCatalog;
  query: string;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<number | null>(null);
  const { games, currency } = catalog;
  const featured = !query ? games[0] : null;
  const offset = featured ? 1 : 0;
  return (
    <>
      {featured && (
        <Spotlight
          game={featured}
          currency={currency}
          onShow={() => setSelected(0)}
        />
      )}
      {games.length > offset && (
        <section className="store-shelf" aria-labelledby="store-shelf-title">
          <div className="store-section-title">
            <h2 id="store-shelf-title">
              {query ? t('store.results', { query }) : t('store.more')}
            </h2>
            {query && (
              <span>
                {t('common.games', { count: catalog.pagination.total })}
              </span>
            )}
          </div>
          <div className="store-grid">
            {games.slice(offset).map((game, i) => (
              <GameCard
                key={game.id}
                game={game}
                currency={currency}
                onShow={() => setSelected(i + offset)}
              />
            ))}
          </div>
        </section>
      )}
      {selected !== null && (
        <GameDetails
          catalog={catalog}
          index={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
});

type SearchProps = { query: string; onSearch: (query: string) => void };

export const StorePage = memo(function StorePage({
  query,
  onSearch,
}: SearchProps) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<StoreCatalog | null>(null);
  const [draft, setDraft] = useState(query);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setCatalog(null);
    invoke<StoreCatalog>('list_store_games', { query: query || null })
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [query, attempt]);
  return (
    <section className="store-page" aria-labelledby="store-title">
      <header className="store-header">
        <h1 id="store-title">{t('nav.store')}</h1>
        <StoreSearch
          submitted={query}
          search={onSearch}
          draft={draft}
          setDraft={setDraft}
        />
      </header>
      {failed ? (
        <div className="store-state" role="alert">
          <h2>{t('store.loadError')}</h2>
          <p>{t('store.unavailable')}</p>
          <button
            className="store-action"
            onClick={() => retry((value) => value + 1)}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : !catalog ? (
        <div className="store-state" role="status">
          <span className="spinner" />
          {t('store.loading')}
        </div>
      ) : !catalog.games.length ? (
        <div className="store-state" role="status">
          <h2>{query ? t('store.noResults', { query }) : t('store.empty')}</h2>
          {query ? (
            <button
              className="store-action"
              onClick={() => {
                setDraft('');
                onSearch('');
              }}
            >
              {t('common.clearSearch')}
            </button>
          ) : (
            <button
              className="store-action"
              onClick={() => retry((value) => value + 1)}
            >
              {t('common.refresh')}
            </button>
          )}
        </div>
      ) : (
        <Catalog catalog={catalog} query={query} />
      )}
    </section>
  );
});
