import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './lib/toast';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { WorkspacesProvider } from './lib/workspaces';
import AuthPage from './pages/AuthPage';
import AppShell from './pages/AppShell';
import HomeRedirect from './pages/HomeRedirect';
import JoinPage from './pages/JoinPage';

// The chat stack (markdown, realtime) is only downloaded once the user is signed in.
const WorkspaceView = lazy(() => import('./pages/WorkspaceView'));

const PageSpinner = () => (
  <div className="center-state">
    <span className="spinner" aria-label="Loading" />
  </div>
);

function RequireAuth({ children }) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) {
    const next = location.pathname === '/' ? '' : `?next=${encodeURIComponent(location.pathname)}`;
    return <Navigate to={`/login${next}`} replace />;
  }
  return children;
}

function CrashScreen() {
  return (
    <div className="center-state">
      <h1 className="center-state__title">Something went wrong</h1>
      <p className="muted">An unexpected error occurred. Reloading usually fixes it.</p>
      <button className="btn btn--primary" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary fallback={<CrashScreen />}>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<AuthPage key="login" mode="login" />} />
            <Route path="/register" element={<AuthPage key="register" mode="register" />} />
            <Route
              element={
                <RequireAuth>
                  <WorkspacesProvider>
                    <AppShell />
                  </WorkspacesProvider>
                </RequireAuth>
              }
            >
              <Route path="/" element={<HomeRedirect />} />
              <Route
                path="/w/:workspaceId"
                element={
                  <Suspense fallback={<PageSpinner />}>
                    <WorkspaceView />
                  </Suspense>
                }
              />
              <Route path="/join/:code" element={<JoinPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
    </ErrorBoundary>
  );
}
