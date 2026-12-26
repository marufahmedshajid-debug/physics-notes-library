import { useState, type FormEvent } from 'react';
import { Check, Upload } from 'lucide-react';
import { useApi, useTitle } from '../../hooks/useApi';
import { useSite } from '../../hooks/useSite';
import { ApiError } from '../../services/api';
import { uploadPdf } from '../../services/upload';
import { bn, formatSize, SOURCE_LABELS } from '../../utils/format';
import { Button, ButtonLink, Input, Notice, Select, Textarea, useConfirm } from '../../components/ui';
import { TaxonomySelect } from '../../components/TaxonomySelect';
import type { Taxonomy } from '../../types';

const emptyForm = {
  noteTitle: '', questionTitle: '', academicYearId: '', subjectId: '', chapterId: '', topic: '',
  sourceType: '', sourceDetails: '', referenceDetails: '', paperCode: '', originalAuthor: '',
};

/** Admin-only: a new PDF always starts as Pending. Nothing here can make it public. */
export function AdminUpload() {
  useTitle('নতুন PDF আপলোড');
  const { config } = useSite();
  const confirm = useConfirm();
  const taxonomy = useApi<Taxonomy>('/taxonomy');
  const [form, setForm] = useState(emptyForm);
  const [collegeName, setCollegeName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const set = (key: keyof typeof emptyForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const maxMb = config?.maxPdfMb ?? 25;

  function fileProblem(f: File | null): string {
    if (!f) return 'PDF ফাইল বেছে নিন';
    if (!f.name.toLowerCase().endsWith('.pdf')) return 'শুধু PDF ফাইল আপলোড করা যাবে';
    if (f.size === 0) return 'ফাইলটি খালি';
    if (f.size > maxMb * 1024 * 1024) return `ফাইলটি অনেক বড়। সর্বোচ্চ ${bn(maxMb)} MB`;
    return '';
  }

  async function send(allowDuplicate: boolean) {
    setError('');
    setErrors({});
    setProgress(0);
    try {
      const res = await uploadPdf({ endpoint: '/admin/uploads', details: { ...form, collegeName }, file: file!, allowDuplicate, onProgress: (p) => { setProgress(p); setVerifying(p >= 100); } });
      setDone(res.id);
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'duplicate_file') {
        const again = await confirm({ title: 'একই ফাইল আগেই আছে', body: `এই PDF আগে “${e.fields.title ?? ''}” নামে আপলোড করা হয়েছে। তবুও আরেকটি কপি আপলোড করবেন?`, action: 'তবুও আপলোড করুন' });
        if (again) return send(true);
        setError('আপলোড বাতিল করা হয়েছে, কারণ একই ফাইল আগেই আছে।');
      } else {
        setErrors(e.fields ?? {});
        setError(e.message);
      }
    } finally {
      setProgress(null);
      setVerifying(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = fileProblem(file);
    if (problem) return setErrors({ file: problem });
    void send(false);
  }

  function another() {
    // Keep year, subject, chapter and source: several answers usually come from one chapter.
    setForm((f) => ({ ...f, noteTitle: '', questionTitle: '', topic: '' }));
    setFile(null);
    setDone(null);
  }

  if (done) {
    return (
      <div className="max-w-lg rounded-2xl border border-rule bg-white p-8 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-100 text-emerald-800"><Check className="size-7" aria-hidden /></span>
        <h1 className="mt-4 font-serif text-2xl font-semibold">PDF জমা হয়েছে</h1>
        <p className="mt-2 leading-relaxed text-muted">ফাইলটি যাচাই করা হয়েছে এবং “অপেক্ষমাণ” অবস্থায় আছে। অনুমোদন ও প্রকাশ না করা পর্যন্ত কেউ এটি দেখতে পাবে না।</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <ButtonLink to="/admin/uploads">পর্যালোচনায় যান</ButtonLink>
          <Button variant="secondary" onClick={another}>আরেকটি আপলোড করুন</Button>
        </div>
      </div>
    );
  }

  const busy = progress !== null;
  return (
    <div className="max-w-2xl">
      <h1 className="font-serif text-2xl font-semibold">নতুন PDF আপলোড</h1>
      <p className="mt-2 text-muted">একটি প্রশ্ন, একটি PDF। পৃষ্ঠা যত লাগে তত হতে পারে।</p>
      {taxonomy.data && taxonomy.data.chapters.length === 0 && (
        <div className="mt-4"><Notice tone="error">আগে “বর্ষ ও বিষয়” এবং “অধ্যায়” পৃষ্ঠায় অন্তত একটি বিষয় ও অধ্যায় যোগ করুন।</Notice></div>
      )}
      <form onSubmit={submit} className="mt-6 space-y-6" noValidate>
        <fieldset disabled={busy} className="space-y-4 rounded-2xl border border-rule bg-white p-5">
          <Input label="প্রশ্ন" value={form.questionTitle} onChange={set('questionTitle')} error={errors.questionTitle} maxLength={500} placeholder="প্রশ্নটি যেমন আছে তেমনই লিখুন" />
          <Input label="নোটের শিরোনাম" value={form.noteTitle} onChange={set('noteTitle')} error={errors.noteTitle} maxLength={200} />
          <TaxonomySelect data={taxonomy.data} errors={errors}
            value={{ academicYearId: form.academicYearId, subjectId: form.subjectId, chapterId: form.chapterId }}
            onChange={(v) => setForm((f) => ({ ...f, ...v }))} />
          <Input label="টপিক" value={form.topic} onChange={set('topic')} error={errors.topic} maxLength={200} />
          <Input label="পেপার কোড" optional value={form.paperCode} onChange={set('paperCode')} error={errors.paperCode} maxLength={50} />
        </fieldset>

        <fieldset disabled={busy} className="space-y-4 rounded-2xl border border-rule bg-white p-5">
          <Select label="উৎসের ধরন" value={form.sourceType} onChange={set('sourceType')} error={errors.sourceType}>
            <option value="">নির্বাচন করুন</option>
            {Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Input label="বই বা উৎসের তথ্য" value={form.sourceDetails} onChange={set('sourceDetails')} error={errors.sourceDetails} maxLength={500} placeholder="যেমন: বইয়ের নাম, লেখক, সংস্করণ" />
          <Textarea label="রেফারেন্সের বিস্তারিত" value={form.referenceDetails} onChange={set('referenceDetails')} error={errors.referenceDetails} maxLength={1000} rows={3} placeholder="যেমন: পৃষ্ঠা নম্বর, লিংক, কোন ক্লাসের লেকচার" />
          <Input label="মূল লেখক" optional value={form.originalAuthor} onChange={set('originalAuthor')} error={errors.originalAuthor} maxLength={200} />
          <Input label="কলেজের নাম" value={collegeName} onChange={(e) => setCollegeName(e.target.value)} error={errors.collegeName} maxLength={200} />
        </fieldset>

        <div className="space-y-4 rounded-2xl border border-rule bg-white p-5">
          <div className="space-y-1.5">
            <label htmlFor="pdf" className="block text-sm font-medium">PDF ফাইল</label>
            <input id="pdf" type="file" accept="application/pdf,.pdf" disabled={busy}
              onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setErrors((x) => ({ ...x, file: f ? fileProblem(f) : '' })); }}
              className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-page file:px-4 file:text-ink" />
            <p className="text-xs text-muted">{file ? `${file.name} (${formatSize(file.size)})` : `সর্বোচ্চ ${bn(maxMb)} MB। স্ক্যান করা পৃষ্ঠা পরিষ্কার ও সোজা হওয়া চাই।`}</p>
            {errors.file && <p className="text-xs text-margin">{errors.file}</p>}
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {busy && (
            <div role="status">
              <div className="h-2 overflow-hidden rounded-full bg-page"><div className="h-full bg-pen" style={{ width: `${progress}%` }} /></div>
              <p className="mt-1 text-xs text-muted">{verifying ? 'ফাইল যাচাই করা হচ্ছে…' : `আপলোড হচ্ছে… ${bn(progress ?? 0)}%`}</p>
            </div>
          )}
          <Button type="submit" loading={busy}><Upload className="size-4" aria-hidden />আপলোড করুন</Button>
        </div>
      </form>
    </div>
  );
}
