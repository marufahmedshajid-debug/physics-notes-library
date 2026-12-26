import { useEffect, useRef, useState } from 'react';
import { useSite } from '../hooks/useSite';

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loader: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loader ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loader = null;
      script.remove();
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return loader;
}

/**
 * What a public form must do about the spam check:
 *   needsToken: wait for the Turnstile token before sending
 *   closed:     the site owner has not set the check up, so the server refuses public forms; do not let people write a long text for nothing
 */
export function useCaptcha() {
  const { config } = useSite();
  const mode = config?.captcha.mode ?? 'off';
  return { needsToken: mode === 'turnstile', closed: mode === 'unavailable' };
}

/** Renders nothing when the check is off. Tokens are single-use: bump `resetKey` after every submit attempt to get a fresh one. */
export function Turnstile({ onToken, resetKey }: { onToken: (token: string | null) => void; resetKey: number }) {
  const { config } = useSite();
  const siteKey = config?.captcha.mode === 'turnstile' ? config.captcha.siteKey : '';
  const el = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const callback = useRef(onToken);
  callback.current = onToken;

  useEffect(() => {
    if (!siteKey) return;
    let id: string | undefined;
    let cancelled = false;
    callback.current(null);
    setFailed(false);
    loadScript()
      .then(() => {
        if (cancelled || !el.current || !window.turnstile) return;
        id = window.turnstile.render(el.current, {
          sitekey: siteKey,
          size: 'flexible',
          callback: (token: string) => callback.current(token),
          'expired-callback': () => callback.current(null),
          'error-callback': () => callback.current(null),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, resetKey]);

  if (!siteKey) return null;
  if (failed) return <p className="text-sm text-margin">নিরাপত্তা যাচাই লোড হয়নি। ইন্টারনেট দেখে পৃষ্ঠাটি রিফ্রেশ করুন।</p>;
  return <div ref={el} className="min-h-[65px]" />;
}

/** A field that real visitors never see. Bots that fill in every input give themselves away. */
export function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
      <label>
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}
