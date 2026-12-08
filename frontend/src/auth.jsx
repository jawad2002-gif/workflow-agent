import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ROLE_PERMS } from './rolePerms.js';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';

const USER_KEY = 'wa-user';
const AuthContext = createContext(null);

function readUser() {
  try {
    return getToken() ? JSON.parse(localStorage.getItem(USER_KEY)) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readUser);

  const logout = useCallback(() => {
    setToken(null);
    try {
      localStorage.removeItem(USER_KEY);
    } catch {
      /* storage unavailable */
    }
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
  }, [logout]);

  // Validate a remembered token once on load.
  useEffect(() => {
    if (getToken()) api.me().then((r) => setUser(r.data)).catch(() => {});
  }, []);

  const startSession = useCallback((r) => {
    setToken(r.data.token);
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(r.data.user));
    } catch {
      /* storage unavailable */
    }
    setUser(r.data.user);
  }, []);

  const login = useCallback(async (email, password) => startSession(await api.login(email, password)), [startSession]);
  const loginAsGuest = useCallback(async () => startSession(await api.demo()), [startSession]);

  const value = useMemo(
    () => ({
      user,
      login,
      loginAsGuest,
      logout,
      isAdmin: user?.role === 'admin',
      can: (p) => (user?.permissions ?? ROLE_PERMS[user?.role] ?? []).includes(p),
      canDecide: (user?.permissions ?? ROLE_PERMS[user?.role] ?? []).includes('approval.decide'),
    }),
    [user, login, loginAsGuest, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
