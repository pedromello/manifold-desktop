import {
  readCharacterPreference,
  saveCharacterPreference,
} from './character-preference';
import { Link } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InstallationPreferences } from './installation';

type InstallationDiagnosticEvent = {
  timestamp: number;
  gameSlug: string;
  event: string;
  releaseId: string | null;
  artifactId: string | null;
  version: string | null;
  totalBytes: string | null;
  errorCode: string | null;
};

type InstallationDiagnostics = {
  appVersion: string;
  events: InstallationDiagnosticEvent[];
};

type SettingsProps = { username?: string; onLogout?: () => void };
export function SettingsPage({ username, onLogout }: SettingsProps) {
  const { t, i18n } = useTranslation();
  const [characters, setCharacters] = useState(readCharacterPreference);
  const [preferences, setPreferences] =
    useState<InstallationPreferences | null>(null);
  const [directory, setDirectory] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] =
    useState<InstallationDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false);

  useEffect(() => {
    invoke<InstallationPreferences>('get_installation_preferences')
      .then((value) => {
        setPreferences(value);
        setDirectory(value.installDirectory ?? '');
      })
      .catch(() => {
        setPreferences(null);
        setErrorKey('settings.loadError');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2500);
    return () => window.clearTimeout(timer);
  }, [saved]);
  useEffect(() => {
    if (!diagnosticsCopied) return;
    const timer = window.setTimeout(() => setDiagnosticsCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [diagnosticsCopied]);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setErrorKey(null);
    try {
      const value = await invoke<InstallationPreferences>(
        'set_installation_preferences',
        {
          installDirectory: directory.trim() || null,
        },
      );
      setPreferences(value);
      setDirectory(value.installDirectory ?? '');
      setSaved(true);
    } catch {
      setErrorKey('settings.saveError');
    } finally {
      setSaving(false);
    }
  }

  async function changeLanguage(language: string) {
    await i18n.changeLanguage(language);
  }

  async function chooseDirectory() {
    setErrorKey(null);
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === 'string') {
        setSaved(false);
        setDirectory(selected);
      }
    } catch {
      setErrorKey('settings.folderError');
    }
  }

  async function loadDiagnostics() {
    setDiagnosticsLoading(true);
    setDiagnosticsError(null);
    setDiagnosticsCopied(false);
    try {
      setDiagnostics(
        await invoke<InstallationDiagnostics>('get_installation_diagnostics'),
      );
    } catch {
      setDiagnosticsError('settings.diagnosticsError');
    } finally {
      setDiagnosticsLoading(false);
    }
  }

  async function copyDiagnostics() {
    if (!diagnostics) return;
    setDiagnosticsError(null);
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      setDiagnosticsCopied(true);
    } catch {
      setDiagnosticsError('settings.diagnosticsCopyError');
    }
  }

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="page-header">
        <h1 id="settings-title">{t('nav.settings')}</h1>
        {onLogout && (
          <div className="account-indicator">
            {username !== undefined ? (
              <>
                <span title={username} dir="auto">
                  {username}
                </span>
                <button type="button" onClick={onLogout}>
                  {t('account.signOut')}
                </button>
              </>
            ) : (
              <Link to="/login">{t('account.signIn')}</Link>
            )}
          </div>
        )}
      </header>
      <section
        className="settings-block character-settings"
        aria-labelledby="appearance-heading"
      >
        <h2 id="appearance-heading">{t('settings.appearance')}</h2>
        <label className="settings-row">
          <span className="settings-copy">
            <strong id="language-label">{t('settings.language')}</strong>
            <span id="language-help">{t('settings.languageHelp')}</span>
          </span>
          <select
            aria-labelledby="language-label"
            aria-describedby="language-help"
            value={i18n.language}
            onChange={(e) => void changeLanguage(e.target.value)}
          >
            <option value="pt-BR">{t('settings.portuguese')}</option>
            <option value="en-US">{t('settings.english')}</option>
          </select>
        </label>
        <label className="settings-row">
          <span className="settings-copy">
            <strong id="characters-label">{t('settings.characters')}</strong>
            <span id="characters-help">{t('settings.charactersHelp')}</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-labelledby="characters-label"
            aria-describedby="characters-help"
            checked={characters}
            onChange={({ currentTarget }) => {
              setCharacters(currentTarget.checked);
              saveCharacterPreference(currentTarget.checked);
            }}
          />
        </label>
      </section>
      <form
        className="settings-block settings-folder"
        onSubmit={save}
        aria-labelledby="install-location"
      >
        <h2 id="install-location">{t('settings.installLocation')}</h2>
        <p id="install-help" className="folder-caption">
          {t('settings.installHelp')}
        </p>
        <div className="folder-fields">
          <input
            aria-describedby="install-help install-location-status"
            aria-labelledby="install-location"
            disabled={loading || saving}
            placeholder={preferences?.defaultInstallDirectory ?? ''}
            value={directory}
            onChange={(e) => {
              setDirectory(e.target.value);
              setSaved(false);
            }}
          />
          <button
            className="secondary-action folder-picker"
            disabled={loading || saving}
            type="button"
            onClick={() => void chooseDirectory()}
          >
            {t('settings.chooseFolder')}
          </button>
        </div>
        <div className="folder-actions">
          <small id="install-location-status">
            {loading
              ? t('settings.loading')
              : directory
                ? t('settings.customLocation')
                : t('settings.defaultLocation')}
          </small>
          {saved && (
            <span className="settings-saved" role="status">
              {t('settings.saved')}
            </span>
          )}
          <button
            className="game-action"
            disabled={loading || saving}
            type="submit"
          >
            {saving ? t('settings.saving') : t('settings.save')}
          </button>
        </div>
        {errorKey && (
          <span className="settings-error" role="alert">
            {t(errorKey)}
          </span>
        )}
      </form>
      <section
        className="settings-block diagnostics-card"
        aria-labelledby="diagnostics-title"
      >
        <h2 id="diagnostics-title">{t('settings.diagnostics')}</h2>
        <div className="settings-row">
          <p className="folder-caption">{t('settings.diagnosticsHelp')}</p>
          <div className="diagnostics-actions">
            <button
              className="secondary-action"
              disabled={diagnosticsLoading}
              type="button"
              onClick={() => void loadDiagnostics()}
            >
              {diagnosticsLoading
                ? t('settings.diagnosticsLoading')
                : t('settings.diagnosticsLoad')}
            </button>
            {diagnostics && (
              <button
                className="secondary-action"
                type="button"
                onClick={() => void copyDiagnostics()}
              >
                {t('settings.diagnosticsCopy')}
              </button>
            )}
          </div>
        </div>
        {diagnosticsError && (
          <p className="settings-error" role="alert">
            {t(diagnosticsError)}
          </p>
        )}
        {diagnostics && (
          <pre className="diagnostics-output" tabIndex={0}>
            {JSON.stringify(diagnostics, null, 2)}
          </pre>
        )}
        {diagnosticsCopied && (
          <span className="settings-saved" role="status">
            {t('settings.diagnosticsCopied')}
          </span>
        )}
      </section>
    </section>
  );
}
