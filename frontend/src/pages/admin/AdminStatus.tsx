import { useTitle } from '../../hooks/useApi';
import { useApi } from '../../hooks/useApi';
import { bn, formatSize } from '../../utils/format';
import { Button, ErrorState, Loading, Notice } from '../../components/ui';

interface Status {
  database: { connected: boolean; latencyMs: number; sizeBytes: number; limitBytes: number; limitIsAppSetting: boolean; error: string | null };
  storage: { recordedBytes: number; limitBytes: number; limitIsAppSetting: boolean; note: string };
  counts: { admins: number; pdfs: number; published: number; pending: number };
  deployment: { platform: string; environment: string | null; region: string | null; commit: string | null; note: string };
  warnings: { level: 'warning' | 'critical'; code: string; message: string }[];
  providerMetrics: null;
  manualChecks: { provider: string; what: string; url: string }[];
}

function Meter({ used, limit }: { used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div className="mt-2">
      <div className="h-2.5 overflow-hidden rounded-full bg-page" role="img" aria-label={`${bn(Math.round(pct))}% ব্যবহৃত`}>
        <div className={`h-full ${pct >= 90 ? 'bg-margin' : pct >= 70 ? 'bg-amber-500' : 'bg-pen'}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-sm">{formatSize(used) || '০ KB'} / {formatSize(limit)} <span className="text-muted">(অ্যাপে ঠিক করা সীমা)</span></p>
    </div>
  );
}

export function AdminStatus() {
  useTitle('সিস্টেম অবস্থা');
  const { data, error, reload, loading } = useApi<Status>('/admin/status');
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <Loading />;
  const { database: db, storage, counts, deployment } = data;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl font-semibold">সিস্টেম অবস্থা</h1>
        <Button small variant="secondary" loading={loading} onClick={reload}>আবার দেখুন</Button>
      </div>

      {data.warnings.length > 0 && (
        <ul className="mb-5 space-y-2" aria-label="সতর্কতা">
          {data.warnings.map((w) => <li key={w.code}><Notice tone={w.level === 'critical' ? 'error' : 'info'}>{w.message}</Notice></li>)}
        </ul>
      )}

      <section className="rounded-xl border border-rule bg-white p-5 text-sm">
        <h2 className="font-serif text-lg font-semibold">ডাটাবেস (Neon)</h2>
        <p className="mt-2">{db.connected ? `সংযুক্ত · সাড়া দিতে ${bn(db.latencyMs)} ms লেগেছে` : 'সংযোগ হয়নি'}</p>
        <p className="mt-1 text-xs text-muted">অনেকক্ষণ কেউ না এলে Neon নিজেই ডাটাবেস ঘুমাতে পাঠায়। এই পৃষ্ঠা খুললেই সেটি জেগে ওঠে, তাই প্রথমবার ধীর লাগতে পারে।</p>
        {db.connected && <Meter used={db.sizeBytes} limit={db.limitBytes} />}
        {db.error && <p className="mt-2 break-all text-margin">{db.error}</p>}
      </section>

      <section className="mt-4 rounded-xl border border-rule bg-white p-5 text-sm">
        <h2 className="font-serif text-lg font-semibold">PDF স্টোরেজ (Tigris)</h2>
        <Meter used={storage.recordedBytes} limit={storage.limitBytes} />
        <p className="mt-2 text-xs text-muted">{storage.note}</p>
      </section>

      <section className="mt-4 rounded-xl border border-rule bg-white p-5 text-sm">
        <h2 className="font-serif text-lg font-semibold">সংখ্যা</h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><dt className="text-muted">মোট PDF</dt><dd className="font-serif text-2xl">{bn(counts.pdfs)}</dd></div>
          <div><dt className="text-muted">প্রকাশিত</dt><dd className="font-serif text-2xl">{bn(counts.published)}</dd></div>
          <div><dt className="text-muted">অপেক্ষমাণ</dt><dd className="font-serif text-2xl">{bn(counts.pending)}</dd></div>
          <div><dt className="text-muted">অ্যাডমিন</dt><dd className="font-serif text-2xl">{bn(counts.admins)}</dd></div>
        </dl>
      </section>

      <section className="mt-4 rounded-xl border border-rule bg-white p-5 text-sm">
        <h2 className="font-serif text-lg font-semibold">ডিপ্লয়মেন্ট (Vercel)</h2>
        {deployment.platform === 'vercel' ? (
          <p className="mt-2">পরিবেশ: {deployment.environment ?? '—'} · অঞ্চল: {deployment.region ?? '—'} · কমিট: {deployment.commit ?? '—'}</p>
        ) : <p className="mt-2 text-muted">এই সার্ভার Vercel-এ চলছে না।</p>}
        <p className="mt-1 text-xs text-muted">{deployment.note}</p>
      </section>

      <section className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm">
        <h2 className="font-serif text-lg font-semibold">নিজে দেখুন</h2>
        <p className="mt-2">Neon-এর কম্পিউট ঘণ্টা ও নেটওয়ার্ক ট্রান্সফার, Tigris-এর রিকোয়েস্ট সংখ্যা এবং Vercel-এর ব্যবহার এই অ্যাপ নিজে মাপতে পারে না। মাসে অন্তত একবার এগুলো দেখে নিন।</p>
        <ul className="mt-3 space-y-2">
          {data.manualChecks.map((m) => (
            <li key={m.provider}><span className="font-medium">{m.provider}:</span> {m.what} — <a href={m.url} target="_blank" rel="noopener noreferrer" className="text-pen underline break-all">{m.url.replace('https://', '')}</a></li>
          ))}
        </ul>
      </section>
    </>
  );
}
