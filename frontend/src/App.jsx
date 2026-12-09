import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import Feed from './components/Feed/Feed';
import Sidebar from './components/Sidebar/Sidebar';
import MobileNavigation from './components/Navigation/MobileNavigation';
import GuestPageShell from './components/Guest/GuestPageShell';
import { API_URL, LOCAL_URL, REMOTE_URL, checkAndSetApiUrl } from './config';
import './App.css';

// После новой выкатки старые чанки исчезают: при ошибке загрузки чанка — одна перезагрузка страницы
// (флаг в sessionStorage не даёт уйти в цикл), иначе ошибка пробрасывается дальше.
const RELOAD_FLAG = 'chunk_reload_once';
const lazyWithReload = (factory) => lazy(() =>
  factory()
    .then((mod) => {
      sessionStorage.removeItem(RELOAD_FLAG);
      return mod;
    })
    .catch((error) => {
      if (!sessionStorage.getItem(RELOAD_FLAG)) {
        sessionStorage.setItem(RELOAD_FLAG, '1');
        window.location.reload();
        return new Promise(() => {});
      }
      throw error;
    })
);

// Маршруты грузятся по требованию: гость в ленте не скачивает чат, создание поста и профиль
const Login = lazyWithReload(() => import('./pages/Login'));
const Register = lazyWithReload(() => import('./pages/Register'));
const ForgotPassword = lazyWithReload(() => import('./pages/ForgotPassword'));
const ResetPassword = lazyWithReload(() => import('./pages/ResetPassword'));
const VerifyEmail = lazyWithReload(() => import('./pages/VerifyEmail'));
const NotFound = lazyWithReload(() => import('./pages/NotFound'));
const SearchPage = lazyWithReload(() => import('./pages/SearchPage'));
const CreatePost = lazyWithReload(() => import('./components/CreatePost/CreatePost'));
const Profile = lazyWithReload(() => import('./components/User/Profile'));
const EditProfile = lazyWithReload(() => import('./components/User/EditProfile'));
const Messages = lazyWithReload(() => import('./components/Messages/Messages'));
const PostPage = lazyWithReload(() => import('./components/Post/PostPage'));
const MobileNotificationsPage = lazyWithReload(() => import('./pages/MobileNotificationsPage'));

const RouteFallback = () => (
  <div style={{
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: '50vh',
    fontSize: '18px',
    color: '#8e8e8e'
  }}>
    Loading...
  </div>
);

const PublicRoute = ({ children, isAuthenticated }) => {
  return !isAuthenticated ? children : <Navigate to="/feed" />;
};

const ShareRedirectHandler = () => {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const redirectTarget = params.get('share_redirect');

    if (!redirectTarget) {
      return;
    }

    params.delete('share_redirect');

    const normalisedTarget = redirectTarget.startsWith('/')
      ? redirectTarget
      : `/${redirectTarget}`;

    // Только внутренний путь: '//host' и '/\\host' браузер трактует как чужой адрес
    if (!/^\/(?![/\\])/.test(normalisedTarget)) {
      navigate('/feed', { replace: true });
      return;
    }

    const remainingQuery = params.toString();
    const nextLocation = remainingQuery
      ? `${normalisedTarget}?${remainingQuery}`
      : normalisedTarget;

    navigate(nextLocation, { replace: true });
  }, [location, navigate]);

  return null;
};

const App = () => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);

  const initializedRef = useRef(false);

  const handleLogout = async () => {
    try {
      const token = localStorage.getItem('token');
      if (token) {
        await fetch(`${API_URL}/api/auth/logout`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        });
      }
    } catch (error) {
      console.error('Logout API error:', error);
    } finally {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      setIsAuthenticated(false);
      setUser(null);
      setUnreadCount(0);
    }
  };

  const fetchUnreadCount = async (authToken) => {
    try {
      const res = await fetch(`${API_URL}/api/notifications?limit=1`, {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setUnreadCount(data.unreadCount || 0);
      }
    } catch (error) {
      console.error('Failed to fetch unread notifications count:', error);
    }
  };

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const initializeApp = async () => {

      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

      if (isLocal) {
        await checkAndSetApiUrl();
      }

      const token = localStorage.getItem('token');
      if (token) {
        fetch(`${API_URL}/api/auth/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        })
          .then(res => {

            if (res.ok) return res.json();
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            setIsAuthenticated(false);
            setUser(null);
            setUnreadCount(0);
            throw new Error('Token verification failed or session expired');
          })
          .then(userData => {
            setIsAuthenticated(true);
            setUser(userData.user);
            localStorage.setItem('user', JSON.stringify(userData.user));
            fetchUnreadCount(token);
          })
          .catch(error => {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            setIsAuthenticated(false);
            setUser(null);
            setUnreadCount(0);
          })
          .finally(() => setLoading(false));
      } else {
        setLoading(false);
        setIsAuthenticated(false);
        setUser(null);
        setUnreadCount(0);
      }
    };

    initializeApp();
  }, []);

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        fontSize: '18px',
        color: '#8e8e8e'
      }}>
        Loading...
      </div>
    );
  }

  return (
    <Router
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true
      }}
    >
      <ShareRedirectHandler />
      <div className="app">
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={
            <PublicRoute isAuthenticated={isAuthenticated}>
              <Login setIsAuthenticated={setIsAuthenticated} setUser={setUser} fetchUnreadCount={fetchUnreadCount} />
            </PublicRoute>
          } />
          <Route path="/register" element={
            <PublicRoute isAuthenticated={isAuthenticated}>
              <Register setIsAuthenticated={setIsAuthenticated} setUser={setUser} />
            </PublicRoute>
          } />
          <Route path="/forgot-password" element={
            <PublicRoute isAuthenticated={isAuthenticated}>
              <ForgotPassword />
            </PublicRoute>
          } />
          <Route path="/reset-password" element={
            <PublicRoute isAuthenticated={isAuthenticated}>
              <ResetPassword />
            </PublicRoute>
          } />
          <Route path="/verify-email" element={<VerifyEmail />} />
          
          <Route path="/*" element={
            isAuthenticated ? (
              <div className="main-layout">
                <Sidebar user={user} onLogout={handleLogout} unreadCount={unreadCount} setUnreadCount={setUnreadCount} />
                <main className="main-content main-content-with-sidebar">
                  <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    <Route path="feed" element={<Feed user={user} />} />
                    <Route path="search" element={<SearchPage />} />
                    <Route path="messages" element={<Messages currentUser={user} />} />
                    <Route path="profile/:username" element={<Profile user={user} />} />
                    <Route path="edit-profile" element={<EditProfile user={user} setUser={setUser} />} />
                    <Route path="create-post" element={<CreatePost />} />
                    <Route path="post/:id" element={<PostPage currentUser={user} />} />
                    <Route path="notifications_mobile" element={<MobileNotificationsPage setUnreadCountGlobal={setUnreadCount} />} />
                    <Route path="*" element={<NotFound />} />
                  </Routes>
                  </Suspense>
                </main>
                <MobileNavigation user={user} onLogout={handleLogout} unreadCount={unreadCount} />
              </div>
            ) : (
              <GuestPageShell
                setIsAuthenticated={setIsAuthenticated}
                setUser={setUser}
                fetchUnreadCount={fetchUnreadCount}
                renderContent={({ openAuthModal }) => (
                  <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    <Route path="feed" element={<Feed user={null} isGuest={true} onRequireAuth={openAuthModal} />} />
                    <Route path="search" element={<SearchPage />} />
                    <Route path="profile/:username" element={<Profile user={null} isGuest={true} onRequireAuth={openAuthModal} />} />
                    <Route path="post/:id" element={<PostPage isGuest={true} onRequireAuth={openAuthModal} />} />
                    <Route path="*" element={<Navigate to="/feed" replace />} />
                  </Routes>
                  </Suspense>
                )}
              />
            )
          } />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </div>
    </Router>
  );
};

export default App;
