import { useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useApi, useTitle } from '../../hooks/useApi';
import { api, ApiError } from '../../services/api';
import { Link, navigate, useLocation } from '../../utils/router';
import { bn, formatDateTime, formatSize } from '../../utils/format';
import { Button, EmptyState, ErrorState, Input, Loading, Modal, Notice, Pagination, Select, useConfirm, useToast } from '../../components/ui';
import type { Paged, Taxonomy } from '../../types';

// ---- Overview ----
interface Overview {
  admins: number; published: number; pending: number; approved: number; rejected: number;
  stored_pdfs: number; pdf_bytes: number; views: number; reports: number; reports_open: number;
  requests_open: number; suggestions_open: number; votes: number; removals_open: number;
  estimatedBytes: number; storageLimitBytes: number;
}

export function AdminDashboard() {
  useTitle('অ্যাডমিন ড্যাশবোর্ড');
  const { data, error, reload } = useApi<Overview>('/admin/overview');
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <Loading />;
  const stats: [string, number, string, string?][] = [
    ['অপেক্ষমাণ আপলোড', data.pending, '/admin/uploads'],
    ['অনুমোদিত, প্রকাশ বাকি', data.approved, '/admin/uploads?status=approved'],
    ['প্রকাশিত PDF', data.published, '/admin/notes?status=published'],
    ['বাতিল আপলোড', data.rejected, '/admin/notes?status=rejected'],
    ['ভুলের রিপোর্ট', data.reports, '/admin/reports', `${bn(data.reports_open)}টির কাজ বাকি`],
    ['খোলা নোটের অনুরোধ', data.requests_open, '/admin/requests?type=note&status=open'],
    ['পরামর্শ বাক্স (খোলা)', data.suggestions_open, '/admin/requests?type=suggestion&status=open'],
    ['মোট ভোট', data.votes, '/admin/requests'],
    ['মোট দেখা', data.views, '/admin/notes?status=published'],
    ['সক্রিয় অ্যাডমিন', data.admins, '/admin/account'],
    ['সরানোর অনুরোধ (বাকি)', data.removals_open, '/admin/removal-requests'],
  ];
  const percent = data.storageLimitBytes ? Math.min(100, (data.estimatedBytes / data.storageLimitBytes) * 100) : 0;
  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">ড্যাশবোর্ড</h1>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {stats.map(([label, value, to, sub]) => (
          <li key={label}>
            <Link to={to} className="block h-full rounded-xl border border-rule bg-white p-4 hover:border-pen">
              <span className="block font-serif text-3xl font-semibold text-pen">{bn(value)}</span>
              <span className="mt-1 block text-sm">{label}</span>
              {sub && <span className="block text-xs text-muted">{sub}</span>}
            </Link>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 mb-3 font-serif text-xl font-semibold">স্টোরেজ</h2>
      <div className="space-y-4 rounded-xl border border-rule bg-white p-5 text-sm">
        <dl className="grid gap-3 sm:grid-cols-2">
          <div><dt className="text-muted">সংরক্ষিত PDF</dt><dd className="text-lg">{bn(data.stored_pdfs)}টি</dd></div>
          <div><dt className="text-muted">ডেটাবেসে লেখা PDF-এর মোট আকার</dt><dd className="text-lg">{formatSize(data.pdf_bytes) || '০ KB'}</dd></div>
        </dl>
        <div>
          <p className="text-muted">আনুমানিক ব্যবহার (অ্যাপে রেকর্ড করা PDF-এর আকারের যোগফল)</p>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-page"><div className={`h-full ${percent > 85 ? 'bg-margin' : 'bg-pen'}`} style={{ width: `${percent}%` }} /></div>
          <p className="mt-1">{formatSize(data.estimatedBytes) || '০ KB'} / {formatSize(data.storageLimitBytes)} (অ্যাপের নিজস্ব সীমা)</p>
        </div>
        <Notice>এগুলো এই অ্যাপের নিজস্ব হিসাব, Tigris বা Neon-এর মাপা সংখ্যা নয়। আসল ব্যবহার দেখতে <Link to="/admin/status" className="text-pen underline">সিস্টেম অবস্থা</Link> পৃষ্ঠার “নিজে দেখুন” তালিকা অনুযায়ী প্রতিটি প্রোভাইডারের ড্যাশবোর্ড খুলুন।</Notice>
      </div>
    </>
  );
}

// ---- Years, subjects, chapters ----
type Kind = 'years' | 'subjects' | 'chapters';
const KIND_LABEL: Record<Kind, string> = { years: 'বর্ষ', subjects: 'বিষয়', chapters: 'অধ্যায়' };

interface Editing {
  kind: Kind;
  id?: number;
  name: string;
  sortOrder: string;
  parent: Record<string, number>;
}

function EditModal({ editing, onClose, onSaved }: { editing: Editing | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={!!editing} onClose={onClose} title={editing ? `${KIND_LABEL[editing.kind]} ${editing.id ? 'সম্পাদনা' : 'যোগ করুন'}` : ''}>
      {editing && <EditFields initial={editing} onSaved={onSaved} />}
    </Modal>
  );
}

function EditFields({ initial, onSaved }: { initial: Editing; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial.name);
  const [sortOrder, setSortOrder] = useState(initial.sortOrder);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api(`/admin/${initial.kind}${initial.id ? `/${initial.id}` : ''}`, { method: initial.id ? 'PATCH' : 'POST', json: { ...initial.parent, name, sortOrder: sortOrder || 0 } });
      toast('সংরক্ষিত হয়েছে');
      onSaved();
    } catch (err) {
      setError((err as ApiError).fields.name ?? (err as ApiError).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Input label="নাম" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={200} />
      <Input label="ক্রম" type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} hint="ছোট সংখ্যা আগে দেখাবে।" />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" loading={busy}>সংরক্ষণ করুন</Button>
    </form>
  );
}

function useDelete(onDone: () => void) {
  const toast = useToast();
  const confirm = useConfirm();
  return async (kind: Kind, id: number, name: string) => {
    if (!(await confirm({ title: `${KIND_LABEL[kind]} মুছবেন?`, body: `"${name}" মুছে যাবে। এর অধীনে কিছু থাকলে মোছা যাবে না।`, action: 'মুছুন', danger: true }))) return;
    try {
      await api(`/admin/${kind}/${id}`, { method: 'DELETE' });
      toast('মুছে ফেলা হয়েছে');
      onDone();
    } catch (err) {
      toast((err as ApiError).message, 'error');
    }
  };
}

const iconButton = 'grid size-10 shrink-0 place-items-center rounded-lg hover:bg-page';
const rows = 'divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-white';

export function AdminSubjects() {
  useTitle('বর্ষ ও বিষয়');
  const { data, error, reload } = useApi<Taxonomy>('/taxonomy');
  const [editing, setEditing] = useState<Editing | null>(null);
  const remove = useDelete(reload);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl font-semibold">বর্ষ ও বিষয়</h1>
        <Button small variant="secondary" onClick={() => setEditing({ kind: 'years', name: '', sortOrder: String(data.years.length + 1), parent: {} })}><Plus className="size-4" aria-hidden />নতুন বর্ষ</Button>
      </div>
      <div className="space-y-8">
        {data.years.map((y) => {
          const subjects = data.subjects.filter((s) => s.academic_year_id === y.id);
          return (
            <section key={y.id}>
              <div className="mb-2 flex items-center gap-1">
                <h2 className="min-w-0 flex-1 font-serif text-lg font-semibold break-words">{y.name}</h2>
                <button type="button" className={iconButton} aria-label={`${y.name} সম্পাদনা`} onClick={() => setEditing({ kind: 'years', id: y.id, name: y.name, sortOrder: String(y.sort_order), parent: {} })}><Pencil className="size-4" /></button>
                <button type="button" className={iconButton} aria-label={`${y.name} মুছুন`} onClick={() => remove('years', y.id, y.name)}><Trash2 className="size-4" /></button>
                <Button small onClick={() => setEditing({ kind: 'subjects', name: '', sortOrder: String(subjects.length + 1), parent: { academicYearId: y.id } })}><Plus className="size-4" aria-hidden />বিষয় যোগ</Button>
              </div>
              {subjects.length ? (
                <ul className={rows}>
                  {subjects.map((s) => (
                    <li key={s.id} className="flex items-center gap-1 py-1 pr-1 pl-4">
                      <span className="min-w-0 flex-1 break-words">{s.name}</span>
                      <Link to={`/admin/chapters?subject=${s.id}`} className="shrink-0 px-2 py-2 text-sm text-pen underline">অধ্যায় ({bn(data.chapters.filter((c) => c.subject_id === s.id).length)})</Link>
                      <button type="button" className={iconButton} aria-label={`${s.name} সম্পাদনা`} onClick={() => setEditing({ kind: 'subjects', id: s.id, name: s.name, sortOrder: String(s.sort_order), parent: { academicYearId: y.id } })}><Pencil className="size-4" /></button>
                      <button type="button" className={iconButton} aria-label={`${s.name} মুছুন`} onClick={() => remove('subjects', s.id, s.name)}><Trash2 className="size-4" /></button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">এখনো কোনো বিষয় নেই।</p>}
            </section>
          );
        })}
      </div>
      <EditModal editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
    </>
  );
}

export function AdminChapters() {
  useTitle('অধ্যায়');
  const { query } = useLocation();
  const { data, error, reload } = useApi<Taxonomy>('/taxonomy');
  const [editing, setEditing] = useState<Editing | null>(null);
  const remove = useDelete(reload);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data) return <Loading />;
  const selected = data.subjects.find((s) => String(s.id) === query.get('subject'));
  const chapters = selected ? data.chapters.filter((c) => c.subject_id === selected.id) : [];
  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">অধ্যায়</h1>
      {data.subjects.length === 0 ? (
        <EmptyState title="আগে বিষয় যোগ করুন"><Link to="/admin/subjects" className="text-pen underline">বর্ষ ও বিষয়ে যান</Link></EmptyState>
      ) : (
        <>
          <Select label="কোন বিষয়ের অধ্যায়" value={selected ? String(selected.id) : ''} onChange={(e) => navigate(e.target.value ? `/admin/chapters?subject=${e.target.value}` : '/admin/chapters', { replace: true })}>
            <option value="">বিষয় বেছে নিন</option>
            {data.years.map((y) => (
              <optgroup key={y.id} label={y.name}>
                {data.subjects.filter((s) => s.academic_year_id === y.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </Select>
          {selected && (
            <div className="mt-5">
              <div className="mb-3"><Button small onClick={() => setEditing({ kind: 'chapters', name: '', sortOrder: String(chapters.length + 1), parent: { subjectId: selected.id } })}><Plus className="size-4" aria-hidden />অধ্যায় যোগ</Button></div>
              {chapters.length ? (
                <ul className={rows}>
                  {chapters.map((c) => (
                    <li key={c.id} className="flex items-center gap-1 py-1 pr-1 pl-4">
                      <span className="min-w-0 flex-1 break-words">{c.name}</span>
                      <button type="button" className={iconButton} aria-label={`${c.name} সম্পাদনা`} onClick={() => setEditing({ kind: 'chapters', id: c.id, name: c.name, sortOrder: String(c.sort_order), parent: { subjectId: selected.id } })}><Pencil className="size-4" /></button>
                      <button type="button" className={iconButton} aria-label={`${c.name} মুছুন`} onClick={() => remove('chapters', c.id, c.name)}><Trash2 className="size-4" /></button>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState title="এই বিষয়ে এখনো কোনো অধ্যায় নেই" />}
            </div>
          )}
        </>
      )}
      <EditModal editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
    </>
  );
}

// ---- Activity log ----
const ACTIONS: Record<string, string> = {
  'admin.login': 'লগইন করেছেন', 'admin.password_change': 'পাসওয়ার্ড বদলেছেন', 'admin.password_set_cli': 'কমান্ড লাইন থেকে পাসওয়ার্ড বসানো হয়েছে',
  'note.upload': 'PDF আপলোড করেছেন', 'note.approve': 'নোট অনুমোদন করেছেন', 'note.publish': 'নোট প্রকাশ করেছেন', 'note.reject': 'নোট বাতিল করেছেন',
  'note.remove': 'নোট সরিয়েছেন', 'note.restore': 'নোট পর্যালোচনায় ফিরিয়েছেন', 'note.unpublish': 'নোটের প্রকাশ বন্ধ করেছেন', 'note.delete': 'নোট মুছেছেন', 'note.edit': 'নোটের তথ্য বদলেছেন', 'note.replace': 'PDF বদলেছেন', 'note.purge_file': 'PDF ফাইল স্থায়ীভাবে মুছেছেন',
  'report.open': 'রিপোর্ট আবার খুলেছেন', 'report.reviewing': 'রিপোর্ট দেখছেন', 'report.resolved': 'রিপোর্ট সমাধান করেছেন', 'report.rejected': 'রিপোর্ট নাকচ করেছেন', 'report.delete': 'রিপোর্ট মুছেছেন',
  'request.open': 'অনুরোধ খোলা রেখেছেন', 'request.under_review': 'অনুরোধ বিবেচনায় নিয়েছেন', 'request.accepted': 'অনুরোধ গ্রহণ করেছেন', 'request.rejected': 'অনুরোধ বাতিল করেছেন', 'request.completed': 'অনুরোধ সম্পন্ন করেছেন', 'request.delete': 'অনুরোধ মুছেছেন',
  'removal_request.open': 'সরানোর অনুরোধ খোলা রেখেছেন', 'removal_request.reviewing': 'সরানোর অনুরোধ দেখছেন', 'removal_request.actioned': 'সরানোর অনুরোধে ব্যবস্থা নিয়েছেন', 'removal_request.rejected': 'সরানোর অনুরোধ নাকচ করেছেন',
  'year.create': 'বর্ষ যোগ করেছেন', 'year.update': 'বর্ষ বদলেছেন', 'year.delete': 'বর্ষ মুছেছেন',
  'subject.create': 'বিষয় যোগ করেছেন', 'subject.update': 'বিষয় বদলেছেন', 'subject.delete': 'বিষয় মুছেছেন',
  'chapter.create': 'অধ্যায় যোগ করেছেন', 'chapter.update': 'অধ্যায় বদলেছেন', 'chapter.delete': 'অধ্যায় মুছেছেন',
};

interface LogRow {
  id: number; action: string; target_type: string; target_id: string; details: string | null; created_at: number; actor: string | null;
}

export function AdminActivity() {
  useTitle('কার্যক্রম');
  const { query } = useLocation();
  const page = Math.max(1, Number(query.get('page')) || 1);
  const list = useApi<Paged<LogRow>>(`/admin/activity?page=${page}`);
  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">কার্যক্রমের লগ</h1>
      {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <EmptyState title="এখনো কোনো কার্যক্রম নেই" /> : (
        <>
          <ul className={rows}>
            {list.data.items.map((a) => (
              <li key={a.id} className="px-4 py-3 text-sm" data-testid="activity-row">
                <div className="flex flex-wrap justify-between gap-x-4">
                  <span><span className="font-medium">{a.actor ?? 'মুছে ফেলা অ্যাকাউন্ট'}</span> {ACTIONS[a.action] ?? a.action}</span>
                  <span className="text-xs text-muted">{formatDateTime(a.created_at)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted break-all">{a.target_type}: {a.target_id}{a.details ? `  ${a.details}` : ''}</p>
              </li>
            ))}
          </ul>
          <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(`/admin/activity?page=${p}`)} />
        </>
      )}
    </>
  );
}
