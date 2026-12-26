import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';

export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError; loading: boolean }>({ path, loading: true });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    // Keep showing the old data on a reload of the same path; clear it when the path changes.
    setState((s) => (s.path === path ? { ...s, error: undefined, loading: true } : { path, loading: true }));
    api<T>(path, { signal: controller.signal })
      .then((data) => setState({ path, data, loading: false }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState({ path, error: err instanceof ApiError ? err : new ApiError(0, 'unknown', 'কিছু একটা সমস্যা হয়েছে।'), loading: false });
      });
    return () => controller.abort();
  }, [path, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = state.path === path ? state : { path, loading: true, data: undefined, error: undefined };
  return { data: current.data, error: current.error, loading: current.loading, reload };
}

export function useTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} | ফিজিক্স নোট লাইব্রেরি` : 'অনলাইন ফিজিক্স নোট লাইব্রেরি';
  }, [title]);
}
