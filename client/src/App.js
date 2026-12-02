import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import { Button, ErrorState, Loading } from './components/ui';
import { useAuth } from './context/AuthContext';
import ErrorPage from './pages/ErrorPage';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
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

// Only the signed-in role's routes are mounted; the API enforces the same rule.
const PAGES = {
  student: [
    ['', <Discover />], ['applications', <Applications />],
    ['submissions', <Submissions />], ['wallet', <Wallet />],
  ],
  college: [['', <Posts />], ['new', <PostForm />], ['posts/:id/edit', <PostForm />], ['leads', <Leads />]],
  brand: [['', <Campaigns />], ['new', <CampaignForm />], ['applicants', <Applicants />]],
  admin: [
    ['', <AdminDashboard tab="overview" />], ['users', <AdminDashboard tab="users" />],
    ['listings', <AdminDashboard tab="listings" />], ['system', <AdminDashboard tab="system" />],
  ],
};
const ROLES = Object.keys(PAGES);

export default function App() {
  const { status, user, error, retry, logout } = useAuth();

  if (status === 'loading') return <Loading label="Signing you in" />;
  if (status === 'error') {
    return (
      <ErrorState error={error} onRetry={retry}>
        <Button variant="secondary" onClick={logout}>Log out</Button>
      </ErrorState>
    );
  }
  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        {ROLES.map((role) => (
          <Route key={role} path={`/${role}/*`} element={<Navigate to="/login" replace />} />
        ))}
        <Route path="*" element={<ErrorPage code={404} home="/login" />} />
      </Routes>
    );
  }
  const home = `/${user.role}`;
  return (
    <Routes>
      <Route element={<Layout />}>
        {PAGES[user.role].map(([path, element]) => (
          <Route key={path} path={`/${user.role}/${path}`} element={element} />
        ))}
      </Route>
      {/* Logging in leaves the URL on /login or /register, so these must lead to the dashboard. */}
      {['/', '/login', '/register'].map((path) => (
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
