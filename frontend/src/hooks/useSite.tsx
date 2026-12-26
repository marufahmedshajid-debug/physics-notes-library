import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../services/api';
import type { AppConfig } from '../types';

/** Public settings from the server (the spam-check mode and its public site key, the contact address, size limits). There is no visitor account. */
const Ctx = createContext<{ config: AppConfig | null }>({ config: null });

export function SiteProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  useEffect(() => {
    api<AppConfig>('/config').then(setConfig).catch(() => {});
  }, []);
  return <Ctx.Provider value={{ config }}>{children}</Ctx.Provider>;
}

export const useSite = () => useContext(Ctx);
