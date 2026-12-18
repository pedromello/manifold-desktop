import { invoke } from '@tauri-apps/api/core';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const catalog = {
  games: [
    {
      id: 'game-1',
      slug: 'capyvarias',
      title: 'Capyvarias',
      description: 'A cozy post-apocalyptic colony game.',
      price: '4.49',
      developerName: 'Piebox',
      tags: ['Cozy', 'Management'],
      bannerUrl: 'https://example.com/banner.jpg',
      iconUrl: null,
      status: 'ACTIVE',
      ownershipStatus: 'CLAIMED',
      purchaseMode: 'PLATFORM',
      externalOffer: null,
      displayPrice: {
        amount: '20.21',
        baseAmount: null,
        currency: 'BRL',
        symbol: 'R$',
      },
      discountLabel: null,
      reviewScore: 'MIXED',
    },
  ],
  pagination: { page: 1, limit: 12, total: 1, pages: 1 },
  currency: 'BRL',
};

afterEach(cleanup);

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'list_store_games') return Promise.resolve(catalog);
    if (command === 'current_user') return Promise.resolve(null);
    return Promise.resolve({});
  });
});

it('renders primary desktop navigation', () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  expect(screen.getByRole('link', { name: 'Store' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Downloads' })).toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Studio' }),
  ).not.toBeInTheDocument();
});

it('renders games returned by the native catalog command', async () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Capyvarias' }),
  ).toBeInTheDocument();
  expect(screen.getByText('R$ 20.21')).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith('list_store_games', {
    query: null,
  });
});

it('reveals Studio only after an authenticated publisher has a studio', async () => {
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'current_user') {
      return Promise.resolve({
        id: 'user-1',
        username: 'publisher',
        email: 'publisher@example.com',
      });
    }
    if (command === 'list_publisher_studios') {
      return Promise.resolve([
        {
          id: 'studio-1',
          slug: 'studio',
          name: 'Studio',
          description: null,
          logoUrl: null,
          isPublisher: true,
          ownerId: 'user-1',
        },
      ]);
    }
    if (command === 'list_store_games') return Promise.resolve(catalog);
    return Promise.resolve({});
  });

  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );

  expect(
    await screen.findByRole('link', { name: 'Studio' }),
  ).toBeInTheDocument();
  expect(screen.getByText('publisher')).toBeInTheDocument();
  expect(screen.queryByText('publisher@example.com')).not.toBeInTheDocument();
});

it('renders a Steam-only promotion without presenting it as free', async () => {
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'list_store_games') {
      return Promise.resolve({
        ...catalog,
        games: [
          {
            ...catalog.games[0],
            id: 'steam-game',
            slug: 'steam-game',
            title: 'Steam Game',
            price: null,
            displayPrice: null,
            status: 'ONLY_DISPLAY',
            ownershipStatus: 'UNCLAIMED',
            purchaseMode: 'STEAM_ONLY',
            externalOffer: {
              amount: '13.39',
              originalAmount: '19.99',
              currency: 'USD',
              discountPercent: 33,
              url: 'https://store.steampowered.com/app/400',
              capturedAt: '2026-08-20T12:00:00.000Z',
            },
          },
        ],
      });
    }
    if (command === 'current_user') return Promise.resolve(null);
    return Promise.resolve({});
  });

  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );

  expect(await screen.findByText('-33%')).toBeInTheDocument();
  expect(screen.getByText('$13.39')).toBeInTheDocument();
  expect(screen.getByText('$19.99')).toBeInTheDocument();
  expect(screen.queryByText('Free')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View on Steam' })).toHaveAttribute(
    'href',
    'https://store.steampowered.com/app/400',
  );
});

it('treats an absent Steam price as unavailable, never free', async () => {
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'list_store_games') {
      return Promise.resolve({
        ...catalog,
        games: [
          {
            ...catalog.games[0],
            id: 'steam-unpriced',
            slug: 'steam-unpriced',
            title: 'Unpriced Steam Game',
            price: null,
            displayPrice: null,
            status: 'ONLY_DISPLAY',
            ownershipStatus: 'UNCLAIMED',
            purchaseMode: 'STEAM_ONLY',
            externalOffer: {
              amount: null,
              originalAmount: null,
              currency: null,
              discountPercent: null,
              url: 'https://store.steampowered.com/app/401',
              capturedAt: '2026-08-20T12:00:00.000Z',
            },
          },
        ],
      });
    }
    if (command === 'current_user') return Promise.resolve(null);
    return Promise.resolve({});
  });

  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );

  expect(
    await screen.findByText('Steam price unavailable'),
  ).toBeInTheDocument();
  expect(screen.queryByText('Free')).not.toBeInTheDocument();
});

it('moves the current page from the store to downloads and settings', async () => {
  vi.mocked(invoke).mockClear();
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  const store = screen.getByRole('link', { name: 'Store' });
  const downloads = screen.getByRole('link', { name: 'Downloads' });
  const settings = screen.getByRole('link', { name: 'Settings' });
  expect(store).toHaveAttribute('aria-current', 'page');
  expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login',
  );

  fireEvent.click(downloads);
  expect(downloads).toHaveAttribute('aria-current', 'page');
  expect(store).not.toHaveAttribute('aria-current');
  fireEvent.click(settings);
  expect(settings).toHaveAttribute('aria-current', 'page');
  expect(downloads).not.toHaveAttribute('aria-current');
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === 'current_user'),
  ).toHaveLength(1);
});

it('keeps a complete avatar initial and signs out through the native command', async () => {
  const username = '👩🏽‍🚀 Nova';
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'current_user')
      return { id: 'demo', username, email: 'demo@example.test' };
    if (command === 'list_store_games') return catalog;
    return [];
  });
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );

  expect(await screen.findByText('👩🏽‍🚀')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.getByTitle(username)).toHaveTextContent(username);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(invoke).toHaveBeenCalledWith('logout');
  expect(
    await screen.findByRole('link', { name: 'Sign in' }),
  ).toBeInTheDocument();
  expect(screen.queryByText(username)).not.toBeInTheDocument();
});

function renderCatalog() {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
}

it('opens the selected game, browses details by keyboard and reuses the list', async ({
  onTestFinished,
}) => {
  // jsdom does not implement the modal methods. Browser checks cover focus and Escape.
  const prototype = HTMLDialogElement.prototype;
  if (!prototype.showModal) {
    Object.assign(prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true;
      },
      close(this: HTMLDialogElement) {
        this.open = false;
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(prototype, 'showModal');
      Reflect.deleteProperty(prototype, 'close');
    });
  }
  const other = {
    ...catalog.games[0],
    title: 'Moon Valley',
    id: 'game-2',
    slug: 'moon-valley',
    description: 'Explore a valley.',
    displayPrice: null,
    price: '0',
  };
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === 'list_store_games'
      ? { ...catalog, games: [...catalog.games, other] }
      : null,
  );
  renderCatalog();
  fireEvent.click(
    await screen.findByRole('button', { name: 'View details for Moon Valley' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Moon Valley' });
  expect(within(dialog).getByText('Free')).toBeInTheDocument();
  fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
  expect(dialog).toHaveAccessibleName('Capyvarias');
  expect(within(dialog).getByText('Cozy')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
  expect(dialog).toHaveAccessibleName('Moon Valley');
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Close details' }),
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'list_store_games'),
  ).toHaveLength(1);
});

it('keeps the first search result in the grid, restores the query and clears it with Escape', async () => {
  renderCatalog();
  await screen.findByText('Capyvarias');
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: '  cozy  ' } });
  fireEvent.submit(screen.getByRole('search'));
  expect(await screen.findByText(/Results for.*cozy/i)).toBeInTheDocument();
  expect(
    await screen.findByRole('heading', { name: /Capyvarias/, level: 3 }),
  ).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith('list_store_games', { query: 'cozy' });
  fireEvent.click(screen.getByRole('link', { name: 'Downloads' }));
  fireEvent.click(screen.getByRole('link', { name: 'Store' }));
  expect(screen.getByRole('searchbox')).toHaveValue('cozy');
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(
    await screen.findByRole('heading', { level: 2, name: 'Capyvarias' }),
  ).toBeInTheDocument();
});

it('does not turn a blank offer into a free game', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === 'list_store_games'
      ? {
          ...catalog,
          games: [{ ...catalog.games[0], price: ' ', displayPrice: null }],
        }
      : null,
  );
  renderCatalog();
  expect(await screen.findByText('Price unavailable')).toBeInTheDocument();
  expect(screen.queryByText('Free')).not.toBeInTheDocument();
});

it('keeps the account shortcut separate from signing out', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === 'current_user'
      ? { id: '1', username: 'Demo', email: 'demo@example.test' }
      : cmd === 'list_store_games'
        ? catalog
        : cmd === 'get_installation_preferences'
          ? { installDirectory: null, defaultInstallDirectory: 'C:/Demo' }
          : [],
  );
  renderCatalog();
  fireEvent.click(
    await screen.findByRole('link', { name: 'Settings for Demo' }),
  );
  expect(
    await screen.findByRole('switch', { name: 'Download characters' }),
  ).toBeChecked();
  expect(invoke).not.toHaveBeenCalledWith('logout');
  expect(screen.queryByText('demo@example.test')).not.toBeInTheDocument();
});

it('opens a studio deep link once the session and studio permissions have loaded', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'current_user')
      return { id: 'demo', username: 'Demo', email: 'demo@example.test' };
    if (cmd === 'list_publisher_studios')
      return [
        { id: 'one', slug: 'team', name: 'Example team', isPublisher: true },
      ];
    if (cmd === 'list_studio_games')
      return [
        {
          id: 'game',
          slug: 'demo',
          title: 'Demo title',
          status: 'ACTIVE',
          description: '',
          bannerUrl: null,
          iconUrl: null,
        },
      ];
    if (cmd === 'list_game_releases')
      return {
        releases: [],
        pagination: { page: 1, pages: 0, total: 0, limit: 20 },
      };
    return [];
  });
  render(
    <MemoryRouter initialEntries={['/studio/team/games/demo']}>
      <App />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Demo title' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Send login code' }),
  ).not.toBeInTheDocument();
});
it('resets the login form when navigating to signup', async () => {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Link to="/signup">Open signup</Link>
      <App />
    </MemoryRouter>,
  );
  expect(await screen.findByLabelText('Email or username')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Open signup' }));
  expect(await screen.findByLabelText('Email')).toBeInTheDocument();
});
