import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, clearApiCache, setAuthToken } from '../lib/api';
import { clearPrivateFileCache } from '../lib/private-file';
import type { Company, CompanyCvTemplate, PortalUser } from '../types/portal';

interface AuthSessionResponse {
  token?: string;
  user: PortalUser;
  company: Company | null;
  template: CompanyCvTemplate | null;
}

interface AuthContextValue {
  user: PortalUser | null;
  company: Company | null;
  template: CompanyCvTemplate | null;
  loading: boolean;
  loginWithCredentials: (email: string, password: string) => Promise<PortalUser>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [template, setTemplate] = useState<CompanyCvTemplate | null>(null);
  const [loading, setLoading] = useState(true);

  const activeSessionAccess = useRef<string | null>(null);
  const updateSessionUser = useCallback((next: PortalUser | null) => {
    const access = next ? JSON.stringify([next.id, next.role, next.permissions ?? null]) : null;
    if (activeSessionAccess.current !== access) {
      clearPrivateFileCache();
      clearApiCache();
      activeSessionAccess.current = access;
    }
    setUser(next);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const data = await apiFetch<AuthSessionResponse>('/api/auth/me', { cache: 'no-store' });
      updateSessionUser(data.user);
      setCompany(data.company);
      setTemplate(data.template);
    } catch {
      updateSessionUser(null);
      setCompany(null);
      setTemplate(null);
    } finally {
      setLoading(false);
    }
  }, [updateSessionUser]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const loginWithCredentials = useCallback(async (email: string, password: string): Promise<PortalUser> => {
    clearApiCache();
    const data = await apiFetch<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.token) {
      setAuthToken(data.token);
    }
    updateSessionUser(data.user);
    setCompany(data.company);
    setTemplate(data.template);
    return data.user;
  }, [updateSessionUser]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    clearApiCache();
    clearPrivateFileCache();
    updateSessionUser(null);
    setCompany(null);
    setTemplate(null);
  }, [updateSessionUser]);

  const logoutAll = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // ignore network error on logout-all
    }
    setAuthToken(null);
    clearApiCache();
    clearPrivateFileCache();
    updateSessionUser(null);
    setCompany(null);
    setTemplate(null);
  }, [updateSessionUser]);

  const value = useMemo(() => ({
    user, company, template, loading, loginWithCredentials, logout, logoutAll, refreshSession,
  }), [user, company, template, loading, loginWithCredentials, logout, logoutAll, refreshSession]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
