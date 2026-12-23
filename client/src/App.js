import { useSyncExternalStore } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import CookieBanner from './components/CookieBanner';
import UpdateBanner from './components/UpdateBanner';
import Layout, { PublicShell } from './components/Layout';
import { Button, ErrorState, Loading } from './components/ui';
import { useAuth } from './context/AuthContext';
import { maintenanceStore } from './services/api';
import ErrorPage from './pages/ErrorPage';
import Landing from './pages/Landing';
import Login from './pages/Login';
import MagicLogin from './pages/MagicLogin';
import Maintenance from './pages/Maintenance';
import PrivacyPolicy from './pages/PrivacyPolicy';
import AccountDeleted from './pages/AccountDeleted';
import Profile from './pages/Profile';
import Register from './pages/Register';
import ResetPassword from './pages/ResetPassword';
import Terms from './pages/Terms';
import ThankYou from './pages/ThankYou';
import VerifyEmail from './pages/VerifyEmail';
import Discover from './pages/student/Discover';
import Applications from './pages/student/Applications';
import Submissions from './pages/student/Submissions';
import Wallet from './pages/student/Wallet';
import Posts from './pages/college/Posts';
import PostForm from './pages/college/PostForm';
import Leads from './pages/college/Leads';
import Campaigns from './pages/brand/Campaigns';
import CampaignForm from './pages/brand/CampaignForm';
import Applicants from './pages/brand/Applicants';
import AdminDashboard from './pages/admin/AdminDashboard';
import AgentDashboard from './pages/agent/AgentDashboard';

// Only the signed-in role's routes are mounted; the API enforces the same rule.
const PAGES = {
  student: [
    ['', <Discover />], ['applications', <Applications />],
    ['submissions', <Submissions />], ['wallet', <Wallet />],
  ],
  college: [['', <Posts />], ['new', <PostForm />], ['posts/:id/edit', <PostForm />], ['leads', <Leads />]],
  brand: [['', <Campaigns />], ['new', <CampaignForm />], ['applicants', <Applicants />]],
  agent: [['', <AgentDashboard />]],
  admin: [
    ['', <AdminDashboard tab="overview" />], ['users', <AdminDashboard tab="users" />],
    ['listings', <AdminDashboard tab="listings" />], ['analytics', <AdminDashboard tab="analytics" />],
    ['system', <AdminDashboard tab="system" />],
  ],
};
Object.values(PAGES).forEach((pages) => pages.push(['profile', <Profile />]));
const ROLES = Object.keys(PAGES);

// Policy pages are readable signed in or out, and need no dashboard around them.
const LEGAL = [['/privacy', <PrivacyPolicy />], ['/terms', <Terms />]].map(([path, page]) => (
  <Route key={path} path={path} element={<PublicShell>{page}</PublicShell>} />
));

function Screens() {
  const { status, user, error, retry, logout, undoToken } = useAuth();
  const maintenance = useSyncExternalStore(maintenanceStore.subscribe, maintenanceStore.get);
  const { pathname } = useLocation();

  if (status === 'loading') return <Loading label="Signing you in" />;
  if (status === 'error') {
    return (
      <ErrorState error={error} onRetry={retry}>
        <Button variant="secondary" onClick={logout}>Log out</Button>
      </ErrorState>
    );
  }
  // Admins and the login page stay reachable so an admin can sign in while everyone else sees the notice.
  if (maintenance && user?.role !== 'admin' && pathname !== '/login') return <Maintenance message={maintenance.message} />;
  // Rendered above the signed-in/out split so the page is not remounted (and the one-time token reused) when the session starts.
  const tokenPage = { '/verify-email': <VerifyEmail />, '/magic-login': <MagicLogin />, '/reset-password': <ResetPassword /> }[pathname];
  if (tokenPage) return tokenPage;
  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        {LEGAL}
        <Route path="/thank-you" element={<PublicShell><ThankYou /></PublicShell>} />
        <Route path="/account-deleted" element={<PublicShell><AccountDeleted /></PublicShell>} />
        {ROLES.map((role) => (
          // Right after deleting an account the old dashboard URL must land on the undo screen, not the login page.
          <Route key={role} path={`/${role}/*`} element={<Navigate to={undoToken ? '/account-deleted' : '/login'} replace />} />
        ))}
        <Route path="*" element={<ErrorPage code={404} home="/" />} />
      </Routes>
    );
  }
  const home = `/${user.role}`;
  return (
    <Routes>
      {LEGAL}
      <Route element={<Layout />}>
        <Route path="/thank-you" element={<ThankYou />} />
        {PAGES[user.role].map(([path, element]) => (
          <Route key={path} path={`/${user.role}/${path}`} element={element} />
        ))}
      </Route>
      {/* Logging in leaves the URL on /login or /register, so these must lead to the dashboard. */}
      {['/', '/login', '/register', '/account-deleted'].map((path) => (
        <Route key={path} path={path} element={<Navigate to={home} replace />} />
      ))}
      {ROLES.filter((role) => role !== user.role).map((role) => (
        <Route
          key={role}
          path={`/${role}/*`}
          element={<ErrorPage code={403} home={home} area={role} role={user.role} />}
        />
      ))}
      <Route path="*" element={<ErrorPage code={404} home={home} />} />
    </Routes>
  );
}

export default function App() {
  return (
    <>
      <UpdateBanner />
      <Screens />
      <CookieBanner />
    </>
  );
}
