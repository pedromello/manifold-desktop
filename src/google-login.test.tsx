import { invoke } from '@tauri-apps/api/core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import i18n from './i18n';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));

afterEach(() => {
  cleanup();
  void i18n.changeLanguage('en-US');
  vi.mocked(invoke).mockReset();
});

function open(route: string) {
  render(
    <MemoryRouter initialEntries={[route]}>
      <App />
    </MemoryRouter>,
  );
}

const first = { id: 'one', username: 'PlayerOne', email: 'one@example.test' };
const second = { id: 'two', username: 'PlayerTwo', email: 'two@example.test' };
const google = { name: 'Sign in with Google' };

it.each(['/login', '/library', '/signup'])(
  'checks the saved session before starting a login at %s',
  async (route) => {
    let finish!: (account: typeof first) => void;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'current_user')
        return new Promise((resolve) => {
          finish = resolve;
        });
      if (command === 'list_library') return { games: [], total: 0 };
      return [];
    });
    open(route);
    expect(screen.queryByRole('button', google)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    await act(async () => finish(first));
    expect(await screen.findByText(first.username)).toBeInTheDocument();
    expect(screen.queryByRole('button', google)).not.toBeInTheDocument();
  },
);

it('replaces library and studio access after signing out and changing Google account', async () => {
  let user: typeof first | null = null;
  const accounts = [first, second];
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'current_user') return user;
    if (command === 'google_login') return (user = accounts.shift()!);
    if (command === 'logout') {
      user = null;
      return;
    }
    if (command === 'list_publisher_studios')
      return user === first
        ? [
            {
              id: 'team',
              slug: 'team',
              name: 'Example',
              isPublisher: true,
              ownerId: first.id,
            },
          ]
        : [];
    if (command === 'list_library')
      return {
        total: 1,
        games: [
          {
            libraryId: user!.id,
            id: user!.id,
            slug: user!.id,
            title: 'Game ' + user!.id,
            developerName: 'Studio',
            acquiredAt: '2026-01-01T00:00:00Z',
            status: 'ACTIVE',
            purchaseMode: 'PLATFORM',
            acquisitionType: 'GRANT',
            acquisitionLabel: 'Grant',
            bannerUrl: null,
            iconUrl: null,
            outlet: null,
          },
        ],
      };
    return [];
  });
  open('/login');
  fireEvent.click(await screen.findByRole('button', google));
  expect(await screen.findByText('Game one')).toBeInTheDocument();
  expect(
    await screen.findByRole('link', { name: 'Studio' }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const next = await screen.findByRole('button', google);
  expect(screen.queryByText('Game one')).not.toBeInTheDocument();
  fireEvent.click(next);
  expect(await screen.findByText('Game two')).toBeInTheDocument();
  expect(screen.queryByText('Game one')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Studio' }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(second.username)).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith('logout');
});

it('cancels on navigation and ignores a late native result', async () => {
  let finish!: (account: typeof first) => void;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'current_user') return null;
    if (command === 'google_login')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return [];
  });
  open('/library');
  fireEvent.click(await screen.findByRole('button', google));
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  fireEvent.click(screen.getByRole('link', { name: 'About' }));
  expect(invoke).toHaveBeenCalledWith('cancel_google');
  await act(async () => finish(first));
  expect(screen.queryByText(first.username)).not.toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalledWith('list_library');
});

it('warns on failed revocation and clears the account view', async () => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'current_user') return first;
    if (command === 'list_library') return { games: [], total: 0 };
    if (command === 'logout') throw new Error('offline');
    return [];
  });
  open('/library');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not confirm sign-out',
  );
  expect(screen.queryByText(first.username)).not.toBeInTheDocument();
  expect(screen.getByRole('button', google)).toBeEnabled();
});

it('returns focus after a rejected callback and allows OTP in Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'current_user') return null;
    if (command === 'google_login') throw 'invalid';
    return [];
  });
  open('/library');
  const label = { name: 'Entrar com Google' };
  fireEvent.click(await screen.findByRole('button', label));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Retorno inválido',
  );
  await vi.waitFor(() =>
    expect(screen.getByRole('button', label)).toHaveFocus(),
  );
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'demo' } });
  fireEvent.submit(screen.getByRole('textbox').closest('form')!);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('request_otp', { login: 'demo' }),
  );
  expect(invoke).not.toHaveBeenCalledWith('list_library');
});
