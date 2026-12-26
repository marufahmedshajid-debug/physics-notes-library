import { useState, type ReactNode } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { Link, navigate, useLocation } from '../utils/router';
import { useApi, useTitle } from '../hooks/useApi';
import { bn } from '../utils/format';
import { ButtonLink, EmptyState, ErrorState, Loading, Pagination } from '../components/ui';
import { NoteList } from '../components/NoteList';
import type { NoteCard, Paged, Year } from '../types';

export function Breadcrumb({ trail }: { trail: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="অবস্থান" className="mb-4 flex flex-wrap items-center gap-1 text-sm text-muted">
      <Link to="/" className="hover:text-pen">হোম</Link>
      {trail.map((t, i) => (
        <span key={i} className="flex items-center gap-1">
          <ChevronRight className="size-3.5" aria-hidden />
          {t.to ? <Link to={t.to} className="hover:text-pen">{t.label}</Link> : <span className="text-ink">{t.label}</span>}
        </span>
      ))}
    </nav>
  );
}

const h1 = 'mb-6 font-serif text-2xl font-semibold sm:text-3xl';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 font-serif text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Home() {
  useTitle();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<{ years: Year[]; recent: NoteCard[]; popular: NoteCard[] }>('/home');
  return (
    <>
      <div className="khata rounded-2xl border border-rule py-8 pr-5 pl-12 sm:py-12 sm:pr-10 sm:pl-16">
        <h1 className="max-w-xl font-serif text-[1.75rem] font-semibold leading-snug sm:text-4xl">প্রশ্নটা খুঁজুন, উত্তরটা পড়ুন</h1>
        <p className="mt-3 max-w-xl leading-relaxed text-muted">পদার্থবিজ্ঞানের প্রতিটি প্রশ্নের আলাদা PDF। কোনো অ্যাকাউন্ট বা লগইন ছাড়াই সরাসরি অনলাইনে পড়ুন।</p>
        <form
          role="search"
          className="mt-6 flex max-w-xl gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : '/search');
          }}
        >
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="নোট খুঁজুন"
            placeholder="প্রশ্ন, টপিক বা অধ্যায়"
            className="min-h-12 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-4 text-base focus:border-pen"
          />
          <button type="submit" aria-label="খুঁজুন" className="grid min-h-12 w-14 shrink-0 place-items-center rounded-lg bg-pen text-white hover:bg-pen-dark"><Search className="size-5" /></button>
        </form>
      </div>

      {error ? <div className="mt-10"><ErrorState message={error.message} onRetry={reload} /></div> : loading && !data ? <Loading /> : data && (
        <>
          <Section title="আপনি কোন বর্ষে?">
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {data.years.map((y, i) => (
                <li key={y.id}>
                  <Link to={`/years/${y.id}`} className="flex h-full flex-col justify-between gap-4 rounded-xl border border-rule border-l-4 border-l-margin bg-white p-4 hover:border-pen hover:border-l-margin">
                    <span className="font-serif text-5xl leading-none text-pen" aria-hidden>{bn(i + 1)}</span>
                    <span className="font-medium">{y.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="সম্প্রতি যোগ হয়েছে">
            {data.recent.length ? <NoteList notes={data.recent} /> : <EmptyState title="এখনো কোনো নোট প্রকাশিত হয়নি">নোট প্রকাশিত হলে এখানে দেখা যাবে।</EmptyState>}
          </Section>

          {data.popular.length > 0 && (
            <Section title="বেশি পড়া হচ্ছে"><NoteList notes={data.popular} /></Section>
          )}

          <div className="mt-10 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-rule bg-white p-5">
              <h2 className="font-serif text-lg font-semibold">অনলাইনে পড়ুন</h2>
              <p className="mt-1 mb-4 text-sm leading-relaxed text-muted">প্রকাশিত সব নোট সবাই পড়তে পারেন। নোটগুলো সাইটের ভেতরেই পড়তে হয়; PDF ডাউনলোড করা যায় না।</p>
              <ButtonLink to="/search"><Search className="size-4" aria-hidden />নোট খুঁজুন</ButtonLink>
            </div>
            <div className="rounded-xl border border-rule bg-white p-5">
              <h2 className="font-serif text-lg font-semibold">যে নোট খুঁজছেন, সেটা নেই?</h2>
              <p className="mt-1 mb-4 text-sm leading-relaxed text-muted">অনুরোধ করুন, অন্যদের অনুরোধে ভোট দিন, অথবা সাইট নিয়ে পরামর্শ দিন।</p>
              <ButtonLink to="/requests" variant="secondary">অনুরোধ ও পরামর্শ বক্স</ButtonLink>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function RowLink({ to, name, count }: { to: string; name: string; count: number }) {
  return (
    <li>
      <Link to={to} className="flex min-h-14 items-center gap-3 border-l-2 border-transparent px-4 py-3 hover:border-margin hover:bg-page/60">
        <span className="min-w-0 flex-1 font-medium break-words">{name}</span>
        <span className="text-sm text-muted">{bn(count)}টি নোট</span>
        <ChevronRight className="size-4 text-muted" aria-hidden />
      </Link>
    </li>
  );
}

const rows = 'divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-white';

export function YearPage({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<{ year: Year; subjects: { id: number; name: string; note_count: number }[] }>(`/years/${id}`);
  useTitle(data?.year.name);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <>
      <Breadcrumb trail={[{ label: data.year.name }]} />
      <h1 className={h1}>{data.year.name}</h1>
      {data.subjects.length
        ? <ul className={rows}>{data.subjects.map((s) => <RowLink key={s.id} to={`/subjects/${s.id}`} name={s.name} count={s.note_count} />)}</ul>
        : <EmptyState title="এই বর্ষে এখনো কোনো বিষয় যোগ করা হয়নি" />}
    </>
  );
}

export function SubjectPage({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<{ subject: { name: string; year_id: number; year_name: string }; chapters: { id: number; name: string; note_count: number }[] }>(`/subjects/${id}`);
  useTitle(data?.subject.name);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading || !data) return <Loading />;
  const s = data.subject;
  return (
    <>
      <Breadcrumb trail={[{ label: s.year_name, to: `/years/${s.year_id}` }, { label: s.name }]} />
      <h1 className={h1}>{s.name}</h1>
      {data.chapters.length
        ? <ul className={rows}>{data.chapters.map((c) => <RowLink key={c.id} to={`/chapters/${c.id}`} name={c.name} count={c.note_count} />)}</ul>
        : <EmptyState title="এই বিষয়ে এখনো কোনো অধ্যায় যোগ করা হয়নি" />}
    </>
  );
}

export function ChapterPage({ id }: { id: string }) {
  const { query } = useLocation();
  const page = Math.max(1, Number(query.get('page')) || 1);
  const { data, error, loading, reload } = useApi<{ chapter: { name: string; subject_id: number; subject_name: string; year_id: number; year_name: string }; notes: Paged<NoteCard> }>(`/chapters/${id}?page=${page}`);
  useTitle(data?.chapter.name);
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading || !data) return <Loading />;
  const c = data.chapter;
  return (
    <>
      <Breadcrumb trail={[{ label: c.year_name, to: `/years/${c.year_id}` }, { label: c.subject_name, to: `/subjects/${c.subject_id}` }, { label: c.name }]} />
      <h1 className={h1}>{c.name}</h1>
      {data.notes.items.length
        ? <NoteList notes={data.notes.items} />
        : <EmptyState title="এই অধ্যায়ে এখনো কোনো নোট প্রকাশিত হয়নি"><Link to="/requests" className="text-pen underline">এই নোটের অনুরোধ করুন</Link></EmptyState>}
      <Pagination page={page} hasMore={data.notes.hasMore} onChange={(p) => navigate(`/chapters/${id}?page=${p}`)} />
    </>
  );
}

export function NotFound() {
  useTitle('পৃষ্ঠাটি নেই');
  return (
    <EmptyState title="এই ঠিকানায় কোনো পৃষ্ঠা নেই">
      <Link to="/" className="text-pen underline">হোম পৃষ্ঠায় যান</Link>
    </EmptyState>
  );
}
