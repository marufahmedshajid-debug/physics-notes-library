import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApi, useTitle } from '../../hooks/useApi';
import { api, ApiError } from '../../services/api';
import { Link, navigate, useLocation } from '../../utils/router';
import { bn, formatDate, REMOVAL_STATUS, REPORT_STATUS, REQUEST_STATUS, REQUEST_TYPE } from '../../utils/format';
import { Badge, Button, EmptyState, ErrorState, Input, Loading, Pagination, Select, Textarea, useConfirm, useToast } from '../../components/ui';
import type { NoteRequest, NoteStatus, Paged, RemovalStatus, ReportStatus, RequestStatus } from '../../types';

function StatusTabs({ base, labels, active }: { base: string; labels: Record<string, string>; active: string }) {
  return (
    <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
      {[['', 'সব'], ...Object.entries(labels)].map(([k, label]) => (
        <Link key={k} to={k ? `${base}?status=${k}` : base} aria-current={active === k ? 'page' : undefined}
          className="shrink-0 rounded-full border border-rule bg-white px-4 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white">{label}</Link>
      ))}
    </div>
  );
}

// ---- Mistake reports ----
interface AdminReport {
  id: string;
  description: string | null;
  status: ReportStatus;
  created_at: number;
  note_id: string;
  question_title: string;
  note_status: NoteStatus;
  has_image: boolean;
}

function ReportRow({ report: r, onChanged }: { report: AdminReport; onChanged: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  async function run(work: () => Promise<unknown>, message: string) {
    try {
      await work();
      toast(message);
      onChanged();
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  }

  return (
    <li className="rounded-xl border border-rule bg-white p-4" data-testid="admin-report">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone={r.status}>{REPORT_STATUS[r.status]}</Badge>
        <span>{formatDate(r.created_at)}</span>
      </div>
      <h3 className="mt-2 font-serif text-lg font-medium leading-snug break-words">{r.question_title}</h3>
      {r.description ? <p className="mt-1 text-sm whitespace-pre-line break-words">{r.description}</p> : <p className="mt-1 text-sm text-muted">কোনো বিবরণ দেওয়া হয়নি</p>}
      {r.has_image && (
        <a href={`/api/admin/reports/${r.id}/image`} target="_blank" rel="noopener noreferrer" className="mt-3 block w-fit">
          <img src={`/api/admin/reports/${r.id}/image`} alt="রিপোর্টের সঙ্গে পাঠানো স্ক্রিনশট" loading="lazy" data-testid="report-image"
            className="max-h-72 max-w-full rounded-lg border border-rule bg-page object-contain" />
        </a>
      )}
      <p className="mt-2 text-xs text-muted">পাঠকের নাম বা পরিচয় রাখা হয় না।</p>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">অবস্থা</span>
          <select value={r.status} data-testid="report-status" className="min-h-9 rounded-lg border border-slate-300 bg-white px-2"
            onChange={(e) => void run(() => api(`/admin/reports/${r.id}`, { method: 'PATCH', json: { status: e.target.value } }), 'অবস্থা বদলানো হয়েছে')}>
            {Object.entries(REPORT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <Link to={`/admin/notes?status=all&q=${encodeURIComponent(r.question_title)}`} className="inline-flex min-h-9 items-center px-2 text-sm text-pen underline">নোটটি খুলুন বা PDF বদলান</Link>
        <Button small variant="danger" onClick={async () => {
          if (await confirm({ title: 'রিপোর্টটি মুছবেন?', body: 'রিপোর্টটি স্থায়ীভাবে মুছে যাবে।', action: 'মুছুন', danger: true })) await run(() => api(`/admin/reports/${r.id}`, { method: 'DELETE' }), 'রিপোর্টটি মুছে ফেলা হয়েছে');
        }}><Trash2 className="size-4" aria-hidden />মুছুন</Button>
      </div>
    </li>
  );
}

export function AdminReports() {
  useTitle('ভুলের রিপোর্ট');
  const { query } = useLocation();
  const status = query.get('status') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const list = useApi<Paged<AdminReport>>(`/admin/reports?page=${page}${status ? `&status=${encodeURIComponent(status)}` : ''}`);
  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">ভুলের রিপোর্ট</h1>
      <StatusTabs base="/admin/reports" labels={REPORT_STATUS} active={status} />
      {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <EmptyState title="এখানে কোনো রিপোর্ট নেই" /> : (
        <>
          <ul className="space-y-3">{list.data.items.map((r) => <ReportRow key={r.id} report={r} onChanged={list.reload} />)}</ul>
          <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(`/admin/reports?page=${p}${status ? `&status=${status}` : ''}`)} />
        </>
      )}
    </>
  );
}

// ---- Note requests & suggestions ----
function RequestRow({ request: r, onChanged }: { request: NoteRequest; onChanged: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState<RequestStatus>(r.status);
  const [link, setLink] = useState(r.linked_note_id ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const changed = status !== r.status || (status === 'completed' && link !== (r.linked_note_id ?? ''));

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/requests/${r.id}`, { method: 'PATCH', json: { status, linkedNoteId: status === 'completed' ? link.trim() || null : null } });
      toast('অবস্থা সংরক্ষিত হয়েছে');
      onChanged();
    } catch (err) {
      setError((err as ApiError).fields.linkedNoteId ?? (err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-rule bg-white p-4" data-testid="admin-request">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone={r.status}>{REQUEST_STATUS[r.status]}</Badge>
        <span>{REQUEST_TYPE[r.type]}</span>
        <span>{bn(r.vote_count)}টি ভোট</span>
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
      <p className="mt-2 text-sm whitespace-pre-line break-words">{r.description}</p>
      <div className="mt-4 space-y-3">
        <Select label="অবস্থা" value={status} onChange={(e) => setStatus(e.target.value as RequestStatus)}>
          {Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        {status === 'completed' && (
          <Input label="প্রকাশিত নোটের লিংক" optional value={link} onChange={(e) => setLink(e.target.value)} placeholder="নোটের পৃষ্ঠার লিংক এখানে পেস্ট করুন" error={error} />
        )}
        {error && status !== 'completed' && <p className="text-xs text-margin">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button small loading={busy} disabled={!changed} onClick={save}>সংরক্ষণ করুন</Button>
          <Button small variant="danger" onClick={async () => {
            if (!(await confirm({ title: 'অনুরোধটি মুছবেন?', body: 'অনুরোধটি ও এর সব ভোট স্থায়ীভাবে মুছে যাবে।', action: 'মুছুন', danger: true }))) return;
            try {
              await api(`/admin/requests/${r.id}`, { method: 'DELETE' });
              toast('অনুরোধটি মুছে ফেলা হয়েছে');
              onChanged();
            } catch (err) {
              toast((err as ApiError).message, 'error');
            }
          }}><Trash2 className="size-4" aria-hidden />স্প্যাম, মুছুন</Button>
        </div>
      </div>
    </li>
  );
}

export function AdminRequests() {
  useTitle('অনুরোধ ও পরামর্শ');
  const { query } = useLocation();
  const status = query.get('status') ?? '';
  const type = query.get('type') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const list = useApi<Paged<NoteRequest>>(`/requests?page=${page}${status ? `&status=${encodeURIComponent(status)}` : ''}${type ? `&type=${encodeURIComponent(type)}` : ''}`);
  const keep = (next: { status?: string; type?: string }) => {
    const p = new URLSearchParams();
    const merged = { status, type, ...next };
    if (merged.status) p.set('status', merged.status);
    if (merged.type) p.set('type', merged.type);
    return `/admin/requests${p.size ? `?${p}` : ''}`;
  };
  return (
    <>
      <h1 className="mb-1 font-serif text-2xl font-semibold">অনুরোধ ও পরামর্শ</h1>
      <p className="mb-4 text-sm text-muted">বেশি ভোট পাওয়া অনুরোধ আগে দেখানো হচ্ছে। “ওয়েবসাইট নিয়ে পরামর্শ” হলো পরামর্শ বাক্সের লেখা।</p>
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {[['', 'সব ধরন'], ...Object.entries(REQUEST_TYPE)].map(([k, label]) => (
          <Link key={k} to={keep({ type: k })} aria-current={type === k ? 'page' : undefined}
            className="shrink-0 rounded-full border border-rule bg-white px-4 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white">{label}</Link>
        ))}
      </div>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {[['', 'সব অবস্থা'], ...Object.entries(REQUEST_STATUS)].map(([k, label]) => (
          <Link key={k} to={keep({ status: k })} aria-current={status === k ? 'page' : undefined}
            className="shrink-0 rounded-full border border-rule bg-white px-4 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white">{label}</Link>
        ))}
      </div>
      {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <EmptyState title="এখানে কোনো অনুরোধ নেই" /> : (
        <>
          <ul className="space-y-3">{list.data.items.map((r) => <RequestRow key={`${r.id}:${r.status}`} request={r} onChanged={list.reload} />)}</ul>
          <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(`${keep({})}${keep({}).includes('?') ? '&' : '?'}page=${p}`)} />
        </>
      )}
    </>
  );
}

// ---- Copyright removal requests ----
interface RemovalRow {
  id: string;
  name: string;
  email: string;
  note_reference: string;
  reason: string;
  evidence: string;
  status: RemovalStatus;
  admin_note: string | null;
  created_at: number;
}

function RemovalItem({ item: r, onChanged }: { item: RemovalRow; onChanged: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<RemovalStatus>(r.status);
  const [note, setNote] = useState(r.admin_note ?? '');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/removal-requests/${r.id}`, { method: 'PATCH', json: { status, adminNote: note } });
      toast('সংরক্ষিত হয়েছে');
      onChanged();
    } catch (err) {
      toast((err as ApiError).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-rule bg-white p-4" data-testid="admin-removal">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone={r.status}>{REMOVAL_STATUS[r.status]}</Badge>
        <span>{formatDate(r.created_at)}</span>
      </div>
      <dl className="mt-3 space-y-2 text-sm [&_dt]:text-xs [&_dt]:text-muted [&_dd]:break-words [&_dd]:whitespace-pre-line">
        <div><dt>আবেদনকারী</dt><dd>{r.name} ({r.email})</dd></div>
        <div><dt>কোন PDF</dt><dd>{r.note_reference}</dd></div>
        <div><dt>কারণ</dt><dd>{r.reason}</dd></div>
        <div><dt>প্রমাণ বা অধিকারের তথ্য</dt><dd>{r.evidence}</dd></div>
      </dl>
      <div className="mt-4 space-y-3">
        <Select label="অবস্থা" value={status} onChange={(e) => setStatus(e.target.value as RemovalStatus)}>
          {Object.entries(REMOVAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Textarea label="অ্যাডমিনের নোট" optional rows={2} value={note} onChange={(e) => setNote(e.target.value)} hint="শুধু অ্যাডমিনরা দেখতে পাবেন।" maxLength={2000} />
        <div className="flex flex-wrap items-center gap-3">
          <Button small loading={busy} onClick={save}>সংরক্ষণ করুন</Button>
          <Link to="/admin/notes?status=published" className="text-sm text-pen underline">প্রকাশিত নোট থেকে সরাতে এখানে যান</Link>
        </div>
      </div>
    </li>
  );
}

export function AdminRemovals() {
  useTitle('সরানোর অনুরোধ');
  const { query } = useLocation();
  const page = Math.max(1, Number(query.get('page')) || 1);
  const list = useApi<Paged<RemovalRow>>(`/admin/removal-requests?page=${page}`);
  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">কপিরাইট ও সরানোর অনুরোধ</h1>
      {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <EmptyState title="কোনো সরানোর অনুরোধ আসেনি" /> : (
        <>
          <ul className="space-y-3">{list.data.items.map((r) => <RemovalItem key={r.id} item={r} onChanged={list.reload} />)}</ul>
          <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(`/admin/removal-requests?page=${p}`)} />
        </>
      )}
    </>
  );
}
