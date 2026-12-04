import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized, tokenStore } from './api';

const USER_KEY = 'ss:user';
const AuthContext = createContext(null);

function readUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => tokenStore.get());
  const [user, setUser] = useState(() => (tokenStore.get() ? readUser() : null));
  const [sessionExpired, setSessionExpired] = useState(false);

  const signIn = useCallback(({ access_token, user: u }) => {
    tokenStore.set(access_token);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setToken(access_token);
    setUser(u);
    setSessionExpired(false);
  }, []);

  const signOut = useCallback((expired = false) => {
    tokenStore.clear();
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
    setSessionExpired(expired);
  }, []);

  useEffect(() => onUnauthorized(() => signOut(true)), [signOut]);

  // Refresh the cached profile in the background (also validates the token).
  useEffect(() => {
    if (!token) return;
    api.auth
      .me()
      .then((u) => {
        setUser(u);
        localStorage.setItem(USER_KEY, JSON.stringify(u));
      })
      .catch(() => {});
  }, [token]);

  const value = useMemo(
    () => ({ token, user, isAuthenticated: Boolean(token), sessionExpired, signIn, signOut }),
    [token, user, sessionExpired, signIn, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
