import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router-dom';
import manifoldLogo from './assets/manifold-logo.png';

const icons = {
  store: (
    <path d="M4.5 10v10h15V10M3 8l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM9 8l1-5m5 5-1-5M10 20v-6h4v6" />
  ),
  library: <path d="M3.5 4v16M7.5 7v13M12 4v16M16 5l4.5 14.5" />,
  downloads: (
    <path d="M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  ),
  studio: (
    <path d="M8 5.5h8c3 0 4.2 1.8 4.8 5l1 5.5c.5 3-2.4 4.2-4.3 2.1L15 15.5H9l-2.5 2.6C4.6 20.2 1.7 19 2.2 16l1-5.5c.6-3.2 1.8-5 4.8-5ZM6 10.5h4m-2-2v4m7-1h.1m2.4-2h.1" />
  ),
  settings: (
    <>
      <path d="m10 3 .5-1h3L14 3l.6 1.6 2 .9 2.4-.6 2 3.4-1.7 1.8v3.8l1.7 1.8-2 3.4-2.4-.6-2 .9L14 21l-.5 1h-3l-.5-1-.6-1.6-2-.9-2.4.6-2-3.4 1.7-1.8v-3.8L3 8.3l2-3.4 2.4.6 2-.9Z" />
      <circle cx="12" cy="12" r="3.3" />
    </>
  ),
  about: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8.5v.1" />
    </>
  ),
  signOut: (
    <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m0-8h11m-4-4 4 4-4 4" />
  ),
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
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

function SectionLink({
  name,
  to,
}: {
  name: Exclude<keyof typeof icons, 'signOut'>;
  to: string;
}) {
  const { t } = useTranslation();
  return (
    <NavLink className="section-link" to={to} end={to === '/'}>
      <Icon name={name} />
      {t(`nav.${name}`)}
    </NavLink>
  );
}

type SidebarProps = {
  checkingSession: boolean;
  username?: string;
  hasStudios: boolean;
  onLogout: () => void;
};

const graphemes =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

function initial(username: string) {
  const name = username.trim();
  return (
    graphemes?.segment(name).containing(0)?.segment ??
    Array.from(name)[0] ??
    ''
  ).toUpperCase();
}

export function Sidebar({
  checkingSession,
  username,
  hasStudios,
  onLogout,
}: SidebarProps) {
  const { t } = useTranslation();
  return (
    <aside className="sidebar">
      <Link className="brand" to="/" aria-label={t('nav.storeHome')}>
        <img width="34" height="34" src={manifoldLogo} alt="" />
        {t('common.manifold')}
      </Link>
      <nav aria-label={t('nav.primary')}>
        <SectionLink name="store" to="/" />
        <SectionLink name="library" to="/library" />
        <SectionLink name="downloads" to="/downloads" />
        {hasStudios && <SectionLink name="studio" to="/studio" />}
      </nav>
      <div className="sidebar-footer">
        <SectionLink name="settings" to="/settings" />
        <SectionLink name="about" to="/about" />
        <div className="sidebar-account">
          {checkingSession ? (
            <span role="status">{t('account.checking')}</span>
          ) : username !== undefined ? (
            <>
              <Link
                className="account-settings"
                to="/settings"
                aria-label={t('account.settingsFor', { username })}
              >
                <span className="account-avatar" aria-hidden="true">
                  {initial(username)}
                </span>
                <strong title={username} dir="auto">
                  {username}
                </strong>
              </Link>
              <button
                type="button"
                onClick={onLogout}
                aria-label={t('account.signOut')}
                title={t('account.signOut')}
              >
                <Icon name="signOut" />
              </button>
            </>
          ) : (
            <NavLink className="account-link" to="/login">
              {t('account.signIn')}
            </NavLink>
          )}
        </div>
      </div>
    </aside>
  );
}
