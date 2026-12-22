import { invoke } from '@tauri-apps/api/core';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthPanel } from './auth';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

afterEach(cleanup);

it('completes the email OTP sign-in flow', async () => {
  const onAuthenticated = vi.fn();
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'request_otp') return Promise.resolve({ message: 'sent' });
    if (command === 'verify_otp') {
      return Promise.resolve({
        id: 'user-1',
        username: 'pedro',
        email: 'pedro@example.com',
      });
    }
    return Promise.resolve({});
  });

  render(<AuthPanel onAuthenticated={onAuthenticated} />);
  fireEvent.change(screen.getByLabelText('Email or username'), {
    target: { value: 'pedro@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send login code' }));

  const code = await screen.findByRole('textbox', { name: /6-digit code/ });
  fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm code' }));

  await vi.waitFor(() =>
    expect(onAuthenticated).toHaveBeenCalledWith({
      id: 'user-1',
      username: 'pedro',
      email: 'pedro@example.com',
    }),
  );
  expect(invoke).toHaveBeenCalledWith('request_otp', {
    login: 'pedro@example.com',
  });
  expect(invoke).toHaveBeenCalledWith('verify_otp', {
    login: 'pedro@example.com',
    code: '123456',
  });
});

it('clears a code when switching accounts and keeps the active mode accessible', async () => {
  vi.mocked(invoke).mockResolvedValue({ message: 'sent' });
  render(<AuthPanel onAuthenticated={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Sign in' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.change(screen.getByLabelText('Email or username'), {
    target: { value: 'demo' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send login code' }));
  const field = await screen.findByRole('textbox', { name: /6-digit code/ });
  fireEvent.change(field, { target: { value: '12-34 56' } });
  expect(field).toHaveValue('123456');
  fireEvent.click(screen.getByRole('button', { name: /another account/i }));
  expect(screen.getByLabelText('Email or username')).toHaveFocus();
  expect(screen.queryByDisplayValue('123456')).not.toBeInTheDocument();
});

it('accepts only the account returned by the native Google login', async () => {
  const account = {
    id: 'existing',
    username: 'player',
    email: 'player@example.test',
  };
  vi.mocked(invoke).mockResolvedValueOnce(account);
  const done = vi.fn();
  render(<AuthPanel onAuthenticated={done} />);
  const google = screen.getByRole('button', { name: 'Sign in with Google' });
  expect(within(google).getByRole('presentation')).toHaveAttribute('alt', '');
  fireEvent.click(google);
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(account));
  expect(invoke).toHaveBeenCalledWith('google_login');
});

it.each(['network', 'invalid', 'expired', 'cancelled'])(
  'restores OTP and retry after %s',
  async (reason) => {
    const done = vi.fn();
    let reject!: (reason: string) => void;
    vi.mocked(invoke)
      .mockImplementationOnce(
        () =>
          new Promise((_, fail) => {
            reject = fail;
          }),
      )
      .mockImplementationOnce(async () => {
        reject(reason);
      });
    render(<AuthPanel onAuthenticated={done} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Google' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Waiting');
    if (reason === 'cancelled') {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(invoke).toHaveBeenCalledWith('cancel_google');
    } else reject(reason);
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i);
    expect(
      screen.getByRole('button', { name: 'Send login code' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Sign in with Google' }),
    ).toBeEnabled();
    expect(done).not.toHaveBeenCalled();
    vi.mocked(invoke).mockReset();
  },
);
