import { useState, type FormEvent } from 'react';
import { Plus, ThumbsUp } from 'lucide-react';
import { useApi, useTitle } from '../hooks/useApi';
import { api, ApiError } from '../services/api';
import { Link, navigate, useLocation } from '../utils/router';
import { bn, formatDate, REQUEST_STATUS, REQUEST_TYPE } from '../utils/format';
import { Badge, Button, EmptyState, ErrorState, Input, Loading, Modal, Notice, Pagination, Select, Textarea, useToast } from '../components/ui';
import { Honeypot, Turnstile, useCaptcha } from '../components/Turnstile';
import type { NoteRequest, Paged, RequestType, Year } from '../types';

function RequestForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const { needsToken, closed } = useCaptcha();
  const years = useApi<{ items: Year[] }>('/years');
  const [form, setForm] = useState({ type: 'note' as RequestType, academicYearId: '', subject: '', chapter: '', topic: '', description: '' });
  const [token, setToken] = useState<string | null>(null);
  const [website, setWebsite] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const isNote = form.type === 'note';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setErrors({});
    if (needsToken && !token) return setError('নিরাপত্তা যাচাই শেষ হওয়া পর্যন্ত অপেক্ষা করুন।');
    setBusy(true);
    try {
      await api('/requests', { method: 'POST', json: { ...form, academicYearId: isNote ? form.academicYearId || null : null, subject: isNote ? form.subject : null, chapter: isNote ? form.chapter : null, captchaToken: token, website } });
      toast('পাঠানো হয়েছে');
      onDone();
    } catch (err) {
      setErrors((err as ApiError).fields);
      setError((err as ApiError).message);
      setResetKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  }

  if (closed) return <Notice tone="error">এই ফর্মটি এখনো চালু করা হয়নি। কিছুদিন পরে আবার চেষ্টা করুন।</Notice>;

  return (
    <form onSubmit={submit} className="relative space-y-4" noValidate>
      <Select label="ধরন" value={form.type} onChange={set('type')}>
        {Object.entries(REQUEST_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      {isNote && (
        <>
          <Select label="বর্ষ" value={form.academicYearId} onChange={set('academicYearId')} error={errors.academicYearId}>
            <option value="">নির্বাচন করুন</option>
            {years.data?.items.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </Select>
          <Input label="বিষয়" value={form.subject} onChange={set('subject')} error={errors.subject} maxLength={200} />
          <Input label="অধ্যায়" value={form.chapter} onChange={set('chapter')} error={errors.chapter} maxLength={200} />
        </>
      )}
      <Input label={isNote ? 'কোন প্রশ্ন বা টপিকের নোট চান' : 'এক লাইনে বলুন'} value={form.topic} onChange={set('topic')} error={errors.topic} maxLength={500} />
      <Textarea label="বিবরণ" value={form.description} onChange={set('description')} error={errors.description} maxLength={2000} />
      <p className="text-xs text-muted">কোনো অ্যাকাউন্ট লাগে না। এখানে যা লিখবেন তা সবাই দেখতে পাবে, তাই ফোন নম্বর বা ব্যক্তিগত তথ্য লিখবেন না।</p>
      <Honeypot value={website} onChange={setWebsite} />
      <Turnstile onToken={setToken} resetKey={resetKey} />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" loading={busy}>পাঠান</Button>
    </form>
  );
}

export function RequestCard({ request: r, onVote }: { request: NoteRequest; onVote?: (r: NoteRequest) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="rounded-xl border border-rule bg-white p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone={r.status}>{REQUEST_STATUS[r.status]}</Badge>
        <span>{REQUEST_TYPE[r.type]}</span>
        <span className="ml-auto">{formatDate(r.created_at)}</span>
      </div>
      <h3 className="mt-2 font-serif text-lg font-medium leading-snug break-words">{r.topic}</h3>
      {r.type === 'note' && (
        <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
          {r.year_name && <span>{r.year_name}</span>}
          {r.subject && <span>{r.subject}</span>}
          {r.chapter && <span>{r.chapter}</span>}
        </p>
      )}
      <p className="mt-2 text-sm leading-relaxed whitespace-pre-line break-words">{r.description}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {onVote ? (
          <Button small variant={r.voted ? 'primary' : 'secondary'} aria-pressed={!!r.voted} loading={busy}
            onClick={async () => { setBusy(true); try { await onVote(r); } finally { setBusy(false); } }}>
            <ThumbsUp className="size-4" aria-hidden />{r.type === 'note' ? 'আমিও এই নোট চাই' : 'আমিও একমত'}
            <span data-testid="vote-count">{bn(r.vote_count)}</span>
          </Button>
        ) : <span className="text-sm text-muted">{bn(r.vote_count)}টি ভোট</span>}
        {r.linked_note_id && <Link to={`/notes/${r.linked_note_id}`} className="text-sm text-pen underline">নোটটি পড়ুন</Link>}
      </div>
    </li>
  );
}

/** First vote from a browser needs the spam check; the server then remembers the browser anonymously and later votes need nothing. */
function VoteCheck({ onToken, onClose }: { onToken: (token: string) => void; onClose: () => void }) {
  const [resetKey] = useState(0);
  return (
    <Modal open onClose={onClose} title="একটি ছোট নিরাপত্তা যাচাই">
      <div className="space-y-4">
        <p className="text-sm">ভোট দিতে কোনো অ্যাকাউন্ট লাগে না। শুধু নিশ্চিত করুন যে আপনি রোবট নন।</p>
        <Turnstile onToken={(t) => t && onToken(t)} resetKey={resetKey} />
      </div>
    </Modal>
  );
}

export function RequestsPage() {
  useTitle('নোটের অনুরোধ ও পরামর্শ');
  const toast = useToast();
  const { query } = useLocation();
  const type = query.get('type') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const list = useApi<Paged<NoteRequest>>(`/requests?page=${page}${type ? `&type=${encodeURIComponent(type)}` : ''}`);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState<NoteRequest | null>(null);

  async function vote(r: NoteRequest, captchaToken: string | null = null) {
    try {
      await api(`/requests/${r.id}/vote`, { method: r.voted ? 'DELETE' : 'PUT', json: captchaToken ? { captchaToken } : {} });
      setChecking(null);
      list.reload();
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'captcha_failed' && !captchaToken) return setChecking(r); // first vote from this browser: show the check
      setChecking(null);
      toast(e.message, 'error');
    }
  }

  const tabs: [string, string][] = [['', 'সব'], ...(Object.entries(REQUEST_TYPE) as [string, string][])];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl font-semibold sm:text-3xl">নোটের অনুরোধ ও পরামর্শ</h1>
        <Button onClick={() => setOpen(true)}><Plus className="size-4" aria-hidden />নতুন অনুরোধ</Button>
      </div>
      <div className="mt-5 flex gap-2 overflow-x-auto pb-1">
        {tabs.map(([k, label]) => (
          <Link key={k} to={k ? `/requests?type=${k}` : '/requests'} aria-current={type === k ? 'page' : undefined}
            className="shrink-0 rounded-full border border-rule bg-white px-4 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white">{label}</Link>
        ))}
      </div>
      <div className="mt-4">
        {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? (
          <EmptyState title="এখানে এখনো কিছু নেই">কোনো নোট দরকার হলে প্রথম অনুরোধটি আপনিই করুন।</EmptyState>
        ) : (
          <>
            <ul className="space-y-3">{list.data.items.map((r) => <RequestCard key={r.id} request={r} onVote={vote} />)}</ul>
            <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(`/requests?page=${p}${type ? `&type=${type}` : ''}`)} />
          </>
        )}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="নতুন অনুরোধ বা পরামর্শ">
        <RequestForm onDone={() => { setOpen(false); list.reload(); }} />
      </Modal>
      {checking && <VoteCheck onClose={() => setChecking(null)} onToken={(t) => void vote(checking, t)} />}
    </>
  );
}
