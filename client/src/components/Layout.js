import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, Building2, ChartColumn, CheckCheck, CirclePlus, Clapperboard, ClipboardList, Compass, LayoutDashboard, LogOut, Megaphone, Moon, Server, Sun, UserRound, Users, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../services/api';
import usePageMeta from '../hooks/usePageMeta';
import { formatDate, ROLE_LABELS } from '../utils';
import DownloadApp from './DownloadApp';
import Footer from './Footer';
import { EmptyState, ErrorState, Loading } from './ui';

const NAV = {
  student: [
    ['/student', 'Discover', Compass],
    ['/student/applications', 'Applications', ClipboardList],
    ['/student/submissions', 'Submissions', Clapperboard],
    ['/student/wallet', 'Wallet', Wallet],
  ],
  college: [
    ['/college', 'Posts', Building2],
    ['/college/new', 'New post', CirclePlus],
    ['/college/leads', 'Leads', Users],
  ],
  brand: [
    ['/brand', 'Campaigns', Megaphone],
    ['/brand/new', 'New campaign', CirclePlus],
    ['/brand/applicants', 'Applicants', Users],
  ],
  agent: [
    ['/agent', 'Dashboard', LayoutDashboard],
  ],
  admin: [
    ['/admin', 'Overview', LayoutDashboard],
    ['/admin/users', 'Users', Users],
    ['/admin/listings', 'Listings', ClipboardList],
    ['/admin/analytics', 'Analytics', ChartColumn],
    ['/admin/system', 'System', Server],
  ],
};

const Brand = () => <span className="brand"><img src="/logo.jpeg" alt="" className="brand-logo" /><span className="brand-name">Campus<b>Cash</b></span></span>;

export const HomeBrand = () => (
  <span className="brand"><img src="/logo.jpeg" alt="" className="brand-logo" /><span className="brand-name">Campus<b>Cash</b></span></span>
);

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const [Icon, label] = theme === 'dark' ? [Sun, 'Switch to light mode'] : [Moon, 'Switch to dark mode'];
  return (
    <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={label} title={label}>
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

const POLL_MS = 60_000;
const NOTICE_ICONS = { admission: Building2, campaign: Megaphone, wallet: Wallet, opportunity: Compass };

function timeAgo(value) {
  const then = new Date(`${value.replace(' ', 'T')}Z`).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return minutes < 10_080 ? `${Math.floor(minutes / 1440)} d ago` : formatDate(value);
}

function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState({ items: null, unread: 0, error: null });
  const root = useRef(null);
  const trigger = useRef(null);

  const load = useCallback(async (signal) => {
    try {
      const data = await api.get('/notifications', { signal });
      setFeed({ items: data.notifications, unread: data.unread_count, error: null });
    } catch (error) {
      if (!signal?.aborted) setFeed((previous) => ({ ...previous, error }));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (!document.hidden) load(controller.signal); };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    // focusin closes the panel when keyboard focus tabs past it; Safari never focuses clicked buttons, so blur is unreliable.
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, [open]);

  const markRead = (body, apply) => {
    setFeed((previous) => ({ ...previous, ...apply(previous) }));
    api.patch('/notifications/read', body).catch(() => load()); // Reload to undo the optimistic change.
  };

  const choose = (notice) => {
    setOpen(false);
    if (!notice.is_read) {
      markRead({ id: notice.id }, ({ items, unread }) => ({
        items: items.map((item) => (item.id === notice.id ? { ...item, is_read: 1 } : item)),
        unread: Math.max(0, unread - 1),
      }));
    }
    if (notice.link) navigate(notice.link);
  };

  const toggle = () => {
    if (!open) load();
    setOpen(!open);
  };

  const { items, unread, error } = feed;
  return (
    <div
      className="bell"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="icon-btn"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls="notice-panel"
        onClick={toggle}
      >
        <Bell size={20} aria-hidden="true" />
        {unread > 0 && <span className="bell-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <section id="notice-panel" className="bell-panel" aria-label="Notifications">
          <header>
            <h2>Notifications</h2>
            <button
              type="button"
              className="bell-all"
              disabled={!unread}
              onClick={() => markRead({ all: true }, ({ items: list }) => ({ items: list.map((item) => ({ ...item, is_read: 1 })), unread: 0 }))}
            >
              <CheckCheck size={18} aria-hidden="true" />Mark all read
            </button>
          </header>
          {error && !items && <ErrorState error={error} onRetry={() => load()} />}
          {!error && !items && <Loading />}
          {items && !items.length && (
            <EmptyState title="No notifications yet"><p className="muted">Updates on your applications and payouts show up here.</p></EmptyState>
          )}
          {items?.length > 0 && (
            <ul>
              {items.map((notice) => {
                const Icon = NOTICE_ICONS[notice.type] || Bell;
                return (
                  <li key={notice.id}>
                    <button type="button" className="bell-item" data-unread={!notice.is_read} onClick={() => choose(notice)}>
                      <Icon size={20} aria-hidden="true" />
                      <span>
                        <strong>{notice.title}</strong>
                        <span>{notice.message}</span>
                        <small className="muted">{timeAgo(notice.created_at)}</small>
                      </span>
                      {!notice.is_read && <span className="bell-dot" role="img" aria-label="Unread" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {error && items && <p className="bell-error" role="alert">Could not refresh. Showing the last loaded list.</p>}
        </section>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, profile, logout } = useAuth();
  const { pathname } = useLocation();
  const name = profile?.college_name || profile?.company_name || user.name;

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <Brand />
        <p className="who"><strong>{name}</strong><span className="muted"> {ROLE_LABELS[user.role].toLowerCase()} account</span></p>
        <Link className="icon-btn profile-link" to={`/${user.role}/profile`} aria-label="Your profile" title="Your profile">
          <UserRound size={20} aria-hidden="true" />
        </Link>
        {!['admin', 'agent'].includes(user.role) && <NotificationBell />}
        <ThemeToggle />
        <button type="button" className="btn btn-secondary" onClick={logout}>
          <LogOut size={18} aria-hidden="true" /><span>Log out</span>
        </button>
      </header>
      <div className="sidebar">
        <Brand />
        <nav aria-label="Main">
          {NAV[user.role].map(([to, label, Icon]) => (
            <NavLink key={to} to={to} end={to === `/${user.role}`}>
              <Icon size={22} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <DownloadApp variant="side" />
      </div>
      <main id="main" tabIndex={-1}><Outlet /></main>
      <Footer />
    </div>
  );
}

export function AuthLayout({ title, description, children }) {
  usePageMeta({ title: `${title} | CampusCash`, description });
  useEffect(() => {
    window.scrollTo(0, 0); // Arriving from far down the landing page would otherwise keep that position.
  }, [title]);
  return (
    <div className="auth">
      <div className="auth-intro">
        <HomeBrand />
        <ThemeToggle />
        <p className="tagline">Your Admission.<br />Your Benefit.</p>
        <p>Get Benefits • Earn • Grow</p>
      </div>
      <main className="auth-panel">
        <Link className="back-link" to="/"><ArrowLeft size={18} aria-hidden="true" />Back to Home</Link>
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}

// Public pages that work signed in or out: the dashboard shell would hide them from guests.
export function PublicShell({ children }) {
  return (
    <div className="landing">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="landing-header">
        <HomeBrand />
        <ThemeToggle />
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <Footer />
    </div>
  );
}
