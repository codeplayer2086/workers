import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, clearApiCache, setAuthToken } from '../lib/api';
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

  const refreshSession = async () => {
    try {
      const data = await apiFetch<AuthSessionResponse>('/api/auth/me', { cache: 'no-store' });
      setUser(data.user);
      setCompany(data.company);
      setTemplate(data.template);
    } catch {
      setUser(null);
      setCompany(null);
      setTemplate(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshSession();
  }, []);

  const loginWithCredentials = async (email: string, password: string): Promise<PortalUser> => {
    clearApiCache();
    const data = await apiFetch<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.token) {
      setAuthToken(data.token);
    }
    setUser(data.user);
    setCompany(data.company);
    setTemplate(data.template);
    return data.user;
  };

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    clearApiCache();
    setUser(null);
    setCompany(null);
    setTemplate(null);
  };

  const logoutAll = async () => {
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // ignore network error on logout-all
    }
    setAuthToken(null);
    clearApiCache();
    setUser(null);
    setCompany(null);
    setTemplate(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        template,
        loading,
        loginWithCredentials,
        logout,
        logoutAll,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
