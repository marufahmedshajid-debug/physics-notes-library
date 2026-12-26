import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { adminSignIn, adminSignOut, fetchAdmin } from '../services/admin-auth';
import type { AdminUser } from '../types';

interface AdminValue {
  admin: AdminUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AdminValue>({ admin: null, loading: true, signIn: async () => {}, signOut: async () => {} });

/** Only the admin area mounts this, so ordinary visitors never ask the server who they are. */
export function AdminProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAdmin().then(setAdmin).catch(() => setAdmin(null)).finally(() => setLoading(false));
  }, []);

  const signIn = useCallback(async (email: string, password: string) => setAdmin(await adminSignIn(email, password)), []);
  const signOut = useCallback(async () => {
    await adminSignOut();
    setAdmin(null);
  }, []);

  return <Ctx.Provider value={{ admin, loading, signIn, signOut }}>{children}</Ctx.Provider>;
}

export const useAdmin = () => useContext(Ctx);
