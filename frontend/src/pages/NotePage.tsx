import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Flag } from 'lucide-react';
import { useApi, useTitle } from '../hooks/useApi';
import { Link } from '../utils/router';
import { formatDate, SOURCE_LABELS } from '../utils/format';
import { Button, ErrorState, Loading, Modal } from '../components/ui';
import { ReportForm } from '../components/ReportForm';
import { Breadcrumb } from './Browse';
import type { NoteDetail } from '../types';

const PdfViewer = lazy(() => import('../components/PdfViewer'));

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function NotePage({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<{ note: NoteDetail }>(`/notes/${id}`);
  const [reporting, setReporting] = useState(false);
  useTitle(data?.note.question_title);

  if (error) return <ErrorState message={error.status === 404 ? 'নোটটি পাওয়া যায়নি। হয়তো এটি সরানো হয়েছে।' : error.message} onRetry={error.status === 404 ? undefined : reload} />;
  if (loading || !data) return <Loading />;
  const n = data.note;

  return (
    <>
      <Breadcrumb trail={[{ label: n.year_name, to: `/years/${n.academic_year_id}` }, { label: n.subject_name, to: `/subjects/${n.subject_id}` }, { label: n.chapter_name, to: `/chapters/${n.chapter_id}` }]} />
      <h1 className="font-serif text-2xl font-semibold leading-snug break-words sm:text-3xl">{n.question_title}</h1>
      <p className="mt-2 text-muted break-words">{n.note_title}</p>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted" data-testid="read-online-note">
          Read your Physics Notes online. PDF downloads are not available.
          <span className="block">আপনার ফিজিক্স নোট অনলাইনে পড়ুন। PDF ডাউনলোড করার সুযোগ নেই।</span>
        </p>
        <Button variant="secondary" onClick={() => setReporting(true)}><Flag className="size-4" aria-hidden />ভুল রিপোর্ট করুন</Button>
      </div>

      <div className="mt-4">
        <Suspense fallback={<Loading label="PDF লোড হচ্ছে…" />}>
          <PdfViewer noteId={id} />
        </Suspense>
      </div>

      <section className="mt-8 rounded-xl border border-rule bg-white px-5 py-3">
        <h2 className="pt-1 font-serif text-lg font-semibold">নোটের তথ্য</h2>
        <dl className="divide-y divide-rule">
          <Fact label="বর্ষ">{n.year_name}</Fact>
          <Fact label="বিষয়">{n.subject_name}</Fact>
          <Fact label="অধ্যায়">{n.chapter_name}</Fact>
          <Fact label="টপিক">{n.topic}</Fact>
          {n.paper_code && <Fact label="পেপার কোড">{n.paper_code}</Fact>}
          <Fact label="উৎসের ধরন">{SOURCE_LABELS[n.source_type]}</Fact>
          <Fact label="বই / উৎস">{n.source_details}</Fact>
          <Fact label="রেফারেন্স">{n.reference_details}</Fact>
          <Fact label="মূল লেখক">{n.original_author ?? 'উল্লেখ করা হয়নি'}</Fact>
          <Fact label="আপলোড করেছেন">{n.uploaded_by}</Fact>
          <Fact label="কলেজ">{n.college_name}</Fact>
          <Fact label="আপলোডের তারিখ">{formatDate(n.created_at)}</Fact>
        </dl>
      </section>
      <p className="mt-4 text-xs text-muted">এই নোট নিয়ে কপিরাইট সংক্রান্ত আপত্তি থাকলে <Link to="/remove-content" className="text-pen underline">সরানোর অনুরোধ করুন</Link>।</p>

      <Modal open={reporting} onClose={() => setReporting(false)} title="ভুল রিপোর্ট করুন">
        <ReportForm noteId={id} onDone={() => setReporting(false)} />
      </Modal>
    </>
  );
}
