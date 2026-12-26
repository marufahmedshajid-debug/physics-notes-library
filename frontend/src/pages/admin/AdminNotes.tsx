import { lazy, Suspense, useRef, useState, type FormEvent } from 'react';
import { Check, EyeOff, Eye, FileUp, Pencil, RotateCcw, Search, Send, Trash2, X } from 'lucide-react';
import { useApi, useTitle } from '../../hooks/useApi';
import { api, ApiError } from '../../services/api';
import { uploadPdf } from '../../services/upload';
import { Link, navigate, useLocation } from '../../utils/router';
import { bn, formatDate, formatSize, NOTE_STATUS, SOURCE_LABELS } from '../../utils/format';
import { Badge, Button, EmptyState, ErrorState, Input, Loading, Modal, Notice, Pagination, Select, Textarea, useConfirm, useToast } from '../../components/ui';
import { TaxonomySelect } from '../../components/TaxonomySelect';
import type { AdminNote, NoteStatus, Paged, Taxonomy } from '../../types';

const PdfViewer = lazy(() => import('../../components/PdfViewer'));

function EditForm({ note, onDone }: { note: AdminNote; onDone: () => void }) {
  const toast = useToast();
  const taxonomy = useApi<Taxonomy>('/taxonomy');
  const [form, setForm] = useState({
    noteTitle: note.note_title, questionTitle: note.question_title,
    academicYearId: String(note.academic_year_id), subjectId: String(note.subject_id), chapterId: String(note.chapter_id),
    topic: note.topic, paperCode: note.paper_code ?? '', sourceType: note.source_type as string,
    sourceDetails: note.source_details, referenceDetails: note.reference_details,
    originalAuthor: note.original_author ?? '', collegeName: note.college_name,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setBusy(true);
    try {
      await api(`/admin/notes/${note.id}`, { method: 'PATCH', json: form });
      toast('তথ্য সংরক্ষিত হয়েছে');
      onDone();
    } catch (err) {
      setErrors((err as ApiError).fields);
      toast((err as ApiError).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Input label="প্রশ্ন" value={form.questionTitle} onChange={set('questionTitle')} error={errors.questionTitle} />
      <Input label="নোটের শিরোনাম" value={form.noteTitle} onChange={set('noteTitle')} error={errors.noteTitle} />
      <TaxonomySelect data={taxonomy.data} errors={errors}
        value={{ academicYearId: form.academicYearId, subjectId: form.subjectId, chapterId: form.chapterId }}
        onChange={(v) => setForm((f) => ({ ...f, ...v }))} />
      <Input label="টপিক" value={form.topic} onChange={set('topic')} error={errors.topic} />
      <Input label="পেপার কোড" optional value={form.paperCode} onChange={set('paperCode')} error={errors.paperCode} />
      <Select label="উৎসের ধরন" value={form.sourceType} onChange={set('sourceType')} error={errors.sourceType}>
        {Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      <Input label="বই বা উৎসের তথ্য" value={form.sourceDetails} onChange={set('sourceDetails')} error={errors.sourceDetails} />
      <Textarea label="রেফারেন্সের বিস্তারিত" rows={3} value={form.referenceDetails} onChange={set('referenceDetails')} error={errors.referenceDetails} />
      <Input label="মূল লেখক" optional value={form.originalAuthor} onChange={set('originalAuthor')} error={errors.originalAuthor} />
      <Input label="কলেজের নাম" value={form.collegeName} onChange={set('collegeName')} error={errors.collegeName} />
      <Button type="submit" loading={busy}>তথ্য সংরক্ষণ করুন</Button>
    </form>
  );
}

function RejectForm({ note, onDone }: { note: AdminNote; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError('কারণ লিখুন');
    setBusy(true);
    try {
      await api(`/admin/notes/${note.id}/reject`, { method: 'POST', json: { reason } });
      toast('আপলোডটি বাতিল করা হয়েছে');
      onDone();
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm break-words">{note.question_title}</p>
      <Textarea label="বাতিলের কারণ" hint="কারণটি অডিট লগে থাকবে।" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="danger" loading={busy}>বাতিল করুন</Button>
    </form>
  );
}

function NoteRow({ note: n, onChanged }: { note: AdminNote; onChanged: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [panel, setPanel] = useState<'preview' | 'edit' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);
  const [replaceProgress, setReplaceProgress] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await work();
      toast(message);
      onChanged();
    } catch (err) {
      toast((err as ApiError).message, 'error');
    } finally {
      setBusy(false);
    }
  }
  const act = (action: string, message: string) => run(() => api(`/admin/notes/${n.id}/${action}`, { method: 'POST', json: {} }), message);

  async function replace(file: File | undefined) {
    if (picker.current) picker.current.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) return toast('শুধু PDF ফাইল বেছে নিন', 'error');
    const body = n.status === 'published'
      ? `“${file.name}” যাচাই হওয়া পর্যন্ত বর্তমান PDF-ই চালু থাকবে। যাচাই সফল হলে নতুন ফাইলটি তার জায়গা নেবে।`
      : `“${file.name}” যাচাই হওয়া পর্যন্ত বর্তমান PDF অপরিবর্তিত থাকবে। যাচাই সফল হলে নতুন ফাইলটি তার জায়গা নেবে।`;
    if (!(await confirm({ title: 'PDF বদলাবেন?', body, action: 'PDF বদলান' }))) return;
    const send = async (allowDuplicate: boolean) => {
      try {
        await uploadPdf({ endpoint: `/admin/notes/${n.id}/replace`, file, allowDuplicate, onProgress: (p) => setReplaceProgress(p) });
      } finally {
        setReplaceProgress(null);
      }
    };
    await run(async () => {
      try {
        await send(false);
      } catch (err) {
        if ((err as ApiError).code !== 'duplicate_file') throw err;
        if (!(await confirm({ title: 'একই ফাইল আগেই আছে', body: 'এই PDF ইতিমধ্যে আপলোড করা আছে। তবুও বদলাবেন?', action: 'তবুও বদলান' }))) throw new ApiError(0, 'cancelled', 'PDF বদলানো হয়নি, কারণ একই ফাইল আগেই আছে।');
        await send(true);
      }
    }, 'PDF বদলানো হয়েছে');
  }

  const s = n.status;
  return (
    <li className="rounded-xl border border-rule bg-white p-4" data-testid="admin-note">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone={s}>{NOTE_STATUS[s]}</Badge>
        <span>{formatDate(n.created_at)}</span>
        <span>{n.has_file ? formatSize(n.file_size) : 'ফাইল নেই'}</span>
        {s === 'published' && <span>দেখা {bn(n.view_count)} বার</span>}
      </div>
      <h3 className="mt-2 font-serif text-lg font-medium leading-snug break-words">{n.question_title}</h3>
      <p className="text-sm text-muted break-words">{n.note_title}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2 [&_dt]:inline [&_dt]:text-muted [&_dd]:inline [&>div]:break-words">
        <div><dt>অবস্থান: </dt><dd>{n.year_name}, {n.subject_name}, {n.chapter_name}</dd></div>
        <div><dt>টপিক: </dt><dd>{n.topic}</dd></div>
        <div><dt>আপলোড করেছেন: </dt><dd>{n.uploaded_by}</dd></div>
        <div><dt>কলেজ: </dt><dd>{n.college_name}</dd></div>
        <div><dt>উৎস: </dt><dd>{SOURCE_LABELS[n.source_type]}, {n.source_details}</dd></div>
        <div><dt>রেফারেন্স: </dt><dd>{n.reference_details}</dd></div>
        <div><dt>মূল লেখক: </dt><dd>{n.original_author ?? 'উল্লেখ নেই'}</dd></div>
        {n.paper_code && <div><dt>পেপার কোড: </dt><dd>{n.paper_code}</dd></div>}
      </dl>
      {n.has_pending && <p className="mt-2 text-sm text-muted">একটি নতুন ফাইল আপলোডের অপেক্ষায় আছে; বর্তমান PDF অপরিবর্তিত।</p>}
      {n.reject_reason && <p className="mt-2 text-sm text-margin">বাতিলের কারণ: {n.reject_reason}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        {n.has_file ? <Button small variant="secondary" onClick={() => setPanel('preview')}><Eye className="size-4" aria-hidden />PDF দেখুন</Button> : null}
        {s === 'pending' && <Button small disabled={busy} onClick={() => act('approve', 'অনুমোদন করা হয়েছে')}><Check className="size-4" aria-hidden />অনুমোদন করুন</Button>}
        {s === 'pending' && <Button small variant="secondary" disabled={busy} onClick={() => run(async () => { await api(`/admin/notes/${n.id}/approve`, { method: 'POST', json: {} }); await api(`/admin/notes/${n.id}/publish`, { method: 'POST', json: {} }); }, 'অনুমোদন ও প্রকাশ করা হয়েছে')}><Send className="size-4" aria-hidden />অনুমোদন ও প্রকাশ</Button>}
        {s === 'approved' && <Button small disabled={busy} onClick={() => act('publish', 'প্রকাশ করা হয়েছে')}><Send className="size-4" aria-hidden />প্রকাশ করুন</Button>}
        {s === 'published' && (
          <Button small variant="secondary" disabled={busy} onClick={async () => {
            if (await confirm({ title: 'প্রকাশ বন্ধ করবেন?', body: 'নোটটি সাইট থেকে সরে যাবে এবং নতুন করে কেউ PDF পড়তে পারবে না। যাঁরা এখন পড়ছেন, তাঁদের পরের পৃষ্ঠা লোডের সময়ই এটি বন্ধ হয়ে যাবে। পরে আবার প্রকাশ করা যাবে।', action: 'প্রকাশ বন্ধ করুন' })) await act('unpublish', 'প্রকাশ বন্ধ করা হয়েছে');
          }}><EyeOff className="size-4" aria-hidden />প্রকাশ বন্ধ করুন</Button>
        )}
        {(s === 'pending' || s === 'approved') && <Button small variant="danger" disabled={busy} onClick={() => setPanel('reject')}><X className="size-4" aria-hidden />বাতিল করুন</Button>}
        <Button small variant="secondary" disabled={busy} onClick={() => setPanel('edit')}><Pencil className="size-4" aria-hidden />তথ্য ঠিক করুন</Button>
        <Button small variant="secondary" disabled={busy} onClick={() => picker.current?.click()}><FileUp className="size-4" aria-hidden />{replaceProgress !== null ? `বদলানো হচ্ছে ${bn(replaceProgress)}%` : 'PDF বদলান'}</Button>
        <input ref={picker} type="file" accept="application/pdf,.pdf" className="hidden" data-testid="replace-input" onChange={(e) => void replace(e.target.files?.[0])} />
        {(s === 'approved' || s === 'published') && (
          <Button small variant="danger" disabled={busy} onClick={async () => {
            if (await confirm({ title: 'নোটটি সরাবেন?', body: 'নোটটি আর কেউ পড়তে পারবে না। পরে ফিরিয়ে আনা যাবে।', action: 'সরান', danger: true })) await act('remove', 'নোটটি সরানো হয়েছে');
          }}><Trash2 className="size-4" aria-hidden />সরান</Button>
        )}
        {(s === 'rejected' || s === 'removed') && n.has_file ? (
          <>
            <Button small variant="secondary" disabled={busy} onClick={() => act('restore', 'আবার পর্যালোচনায় নেওয়া হয়েছে')}><RotateCcw className="size-4" aria-hidden />পর্যালোচনায় ফেরান</Button>
            <Button small variant="danger" disabled={busy} onClick={async () => {
              if (await confirm({ title: 'ফাইল স্থায়ীভাবে মুছবেন?', body: 'PDF ফাইলটি স্টোরেজ থেকে মুছে যাবে এবং আর ফিরিয়ে আনা যাবে না। নোটের তথ্য থেকে যাবে।', action: 'স্থায়ীভাবে মুছুন', danger: true })) {
                await run(() => api(`/admin/notes/${n.id}/file`, { method: 'DELETE' }), 'ফাইলটি মুছে ফেলা হয়েছে');
              }
            }}><Trash2 className="size-4" aria-hidden />ফাইল মুছুন</Button>
          </>
        ) : null}
        {s !== 'published' && (
          <Button small variant="danger" disabled={busy} onClick={async () => {
            if (await confirm({ title: 'নোটটি স্থায়ীভাবে মুছবেন?', body: 'নোটের তথ্য, এর রিপোর্ট ও PDF ফাইল মুছে যাবে। এটি ফেরানো যায় না।', action: 'স্থায়ীভাবে মুছুন', danger: true })) await run(() => api(`/admin/notes/${n.id}`, { method: 'DELETE' }), 'নোটটি মুছে ফেলা হয়েছে');
          }}><Trash2 className="size-4" aria-hidden />মুছুন</Button>
        )}
        {s === 'published' && <Link to={`/notes/${n.id}`} className="inline-flex min-h-9 items-center px-2 text-sm text-pen underline">সাইটে দেখুন</Link>}
      </div>

      <Modal open={panel === 'preview'} onClose={() => setPanel(null)} title="PDF পর্যালোচনা" wide>
        <Suspense fallback={<Loading label="PDF লোড হচ্ছে…" />}><PdfViewer noteId={n.id} admin /></Suspense>
      </Modal>
      <Modal open={panel === 'edit'} onClose={() => setPanel(null)} title="নোটের তথ্য ঠিক করুন">
        <EditForm note={n} onDone={() => { setPanel(null); onChanged(); }} />
      </Modal>
      <Modal open={panel === 'reject'} onClose={() => setPanel(null)} title="আপলোড বাতিল করুন">
        <RejectForm note={n} onDone={() => { setPanel(null); onChanged(); }} />
      </Modal>
    </li>
  );
}

function NoteBrowser({ title, base, statuses, fallback }: { title: string; base: string; statuses: (NoteStatus | 'all')[]; fallback: NoteStatus | 'all' }) {
  useTitle(title);
  const { query } = useLocation();
  const status = (query.get('status') as NoteStatus | 'all' | null) ?? fallback;
  const q = query.get('q') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const [text, setText] = useState(q);

  const to = (next: { status?: string; q?: string; page?: number }) => {
    const p = new URLSearchParams();
    const merged = { status, q, page: 1, ...next };
    p.set('status', merged.status);
    if (merged.q) p.set('q', merged.q);
    if (merged.page > 1) p.set('page', String(merged.page));
    return `${base}?${p}`;
  };

  const params = new URLSearchParams({ page: String(page) });
  if (status !== 'all') params.set('status', status);
  if (q) params.set('q', q);
  const list = useApi<Paged<AdminNote>>(`/admin/notes?${params}`);

  return (
    <>
      <h1 className="mb-4 font-serif text-2xl font-semibold">{title}</h1>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {statuses.map((s) => (
          <Link key={s} to={to({ status: s })} aria-current={status === s ? 'page' : undefined}
            className="shrink-0 rounded-full border border-rule bg-white px-4 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white">
            {s === 'all' ? 'সব' : NOTE_STATUS[s]}
          </Link>
        ))}
      </div>
      <form role="search" className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); navigate(to({ q: text.trim() }), { replace: true }); }}>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="নোট খুঁজুন" placeholder="প্রশ্ন, টপিক, বিষয় বা অধ্যায়"
          className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base focus:border-pen" />
        <Button type="submit" variant="secondary" aria-label="খুঁজুন"><Search className="size-5" aria-hidden /></Button>
      </form>
      <div className="mt-4">
        {list.error ? <ErrorState message={list.error.message} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? (
          <EmptyState title="এখানে কোনো নোট নেই" />
        ) : (
          <>
            <p className="sr-only" aria-live="polite">{bn(list.data.items.length)}টি নোট</p>
            <ul className="space-y-3">{list.data.items.map((n) => <NoteRow key={n.id} note={n} onChanged={list.reload} />)}</ul>
            <Pagination page={page} hasMore={list.data.hasMore} onChange={(p) => navigate(to({ page: p }))} />
          </>
        )}
      </div>
    </>
  );
}

export function AdminUploads() {
  return <NoteBrowser key="uploads" title="আপলোড পর্যালোচনা" base="/admin/uploads" statuses={['pending', 'approved']} fallback="pending" />;
}

export function AdminAllNotes() {
  return <NoteBrowser key="notes" title="সব PDF" base="/admin/notes" statuses={['all', 'pending', 'approved', 'published', 'rejected', 'removed']} fallback="all" />;
}
