import logo from './assets/manifold-logo.png';
import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AuthPanel, AuthUser } from './auth';
import { appConfig } from './config';
import { DownloadsPage } from './downloads';
import { InstallationProvider } from './installation';
import { LibraryPage } from './library';
import {
  isPublisherError,
  publisherAdapter,
  publisherFixturesEnabled,
  PublisherStudio,
} from './publishing';
import { ReleaseWizardRoute } from './release-wizard';
import { SettingsPage } from './settings';
import { StorePage } from './store';
import { Sidebar } from './Sidebar';
import { StudioGamePage, StudioPage } from './studio';

type AppInfo = {
  version: string;
  environment: string;
  platform: string;
  architecture: string;
};

export function ApplicationInfo() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    invoke<AppInfo>('application_info', { environment: appConfig.environment })
      .then(setInfo)
      .catch(() =>
        setInfo({
          version: 'web',
          environment: appConfig.environment,
          platform: navigator.platform,
          architecture: 'browser',
        }),
      );
  }, []);
  return (
    <section className="about-page">
      <header className="page-header">
        <h1>{t('nav.about')}</h1>
      </header>
      <div className="about-brand">
        <img src={logo} alt="" width="62" height="62" />
        <div>
          <h2>Manifold Desktop</h2>
          {info && (
            <p>
              {t('about.version')} {info.version}
            </p>
          )}
        </div>
      </div>
      {info && (
        <dl>
          <dt>{t('about.environment')}</dt>
          <dd>{info.environment}</dd>
          <dt>{t('about.operatingSystem')}</dt>
          <dd>{info.platform}</dd>
          <dt>{t('about.architecture')}</dt>
          <dd>{info.architecture}</dd>
        </dl>
      )}
    </section>
  );
}

function AppShell() {
  const { t } = useTranslation();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [logoutWarning, setLogoutWarning] = useState(false);
  const [availableStudios, setStudios] = useState<PublisherStudio[] | null>(
    null,
  );
  const studios = availableStudios ?? [];
  const [storeQuery, setStoreQuery] = useState('');
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    if (publisherFixturesEnabled) {
      setUser({
        id: 'fixture-user',
        username: 'publisher',
        email: 'publisher@example.test',
      });
      setCheckingSession(false);
      return;
    }
    let active = true;
    invoke<AuthUser | null>('current_user')
      .catch(() => null)
      .then((account) => {
        if (!active) return;
        setUser(account);
        setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setStudios(null);
      return;
    }
    let active = true;
    publisherAdapter
      .listStudios()
      .then((values) => {
        if (active) setStudios(values);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStudios([]);
        if (
          isPublisherError(error) &&
          error.code === 'AUTHENTICATION_REQUIRED'
        ) {
          setUser(null);
        }
      });
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    const connected = () => setOnline(true);
    const disconnected = () => setOnline(false);
    window.addEventListener('online', connected);
    window.addEventListener('offline', disconnected);
    return () => {
      window.removeEventListener('online', connected);
      window.removeEventListener('offline', disconnected);
    };
  }, []);

  const expireSession = useCallback(() => {
    setUser(null);
    setStudios(null);
  }, []);

  async function handleLogout() {
    if (checkingSession) return;
    setCheckingSession(true);
    setLogoutWarning(false);
    try {
      await invoke('logout');
    } catch {
      setLogoutWarning(true);
    } finally {
      expireSession();
      setCheckingSession(false);
    }
  }

  const checking = (
    <div className="catalog-state" role="status">
      {t('account.checking')}
    </div>
  );

  return (
    <div className="app-shell">
      <Sidebar
        checkingSession={checkingSession}
        username={user?.username}
        hasStudios={studios.length > 0}
        onLogout={handleLogout}
      />
      <main className="content">
        {!online && (
          <div className="offline-banner" role="status">
            {t('errors.offline')}
          </div>
        )}
        {logoutWarning && !user && (
          <div role="alert" className="offline-banner">
            {t('account.logoutWarning')}
          </div>
        )}
        <Routes>
          <Route
            path="/"
            element={<StorePage query={storeQuery} onSearch={setStoreQuery} />}
          />
          <Route element={checkingSession ? checking : <Outlet />}>
            <Route
              path="/library"
              element={
                <LibraryPage
                  key={user?.id}
                  user={user}
                  onAuthenticated={setUser}
                  onSessionExpired={expireSession}
                />
              }
            />
            <Route
              path="/login"
              element={
                user ? (
                  <Navigate replace to="/library" />
                ) : (
                  <AuthPanel onAuthenticated={setUser} />
                )
              }
            />
            <Route
              path="/signup"
              element={
                user ? (
                  <Navigate replace to="/library" />
                ) : (
                  <AuthPanel
                    key="signup"
                    initialMode="signup"
                    onAuthenticated={setUser}
                  />
                )
              }
            />
          </Route>
          <Route
            element={
              checkingSession || (user && availableStudios === null) ? (
                checking
              ) : user && studios.length > 0 ? (
                <Outlet />
              ) : (
                <Navigate replace to={user ? '/library' : '/login'} />
              )
            }
          >
            <Route
              path="/studio"
              element={
                <StudioPage studios={studios} onUnauthorized={expireSession} />
              }
            />
            <Route
              path="/studio/:studioSlug/games/:gameSlug"
              element={
                <StudioGamePage
                  studios={studios}
                  onUnauthorized={expireSession}
                />
              }
            />
            <Route
              path="/studio/:studioSlug/games/:gameSlug/releases/new"
              element={
                <ReleaseWizardRoute
                  studios={studios}
                  onUnauthorized={expireSession}
                />
              }
            />
            <Route
              path="/studio/:studioSlug/games/:gameSlug/releases/:releaseId"
              element={
                <ReleaseWizardRoute
                  studios={studios}
                  onUnauthorized={expireSession}
                />
              }
            />
          </Route>
          <Route path="/downloads" element={<DownloadsPage />} />
          <Route
            path="/settings"
            element={
              <SettingsPage
                username={user?.username}
                onLogout={checkingSession ? undefined : handleLogout}
              />
            }
          />
          <Route path="/about" element={<ApplicationInfo />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <InstallationProvider>
      <AppShell />
    </InstallationProvider>
  );
}
