import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { useApi, useTitle } from '../hooks/useApi';
import { navigate, useLocation } from '../utils/router';
import { Button, EmptyState, ErrorState, Loading, Pagination } from '../components/ui';
import { NoteList } from '../components/NoteList';
import { TaxonomySelect, type TaxonomyValue } from '../components/TaxonomySelect';
import type { NoteCard, Paged, Taxonomy } from '../types';

export function SearchPage() {
  useTitle('নোট খুঁজুন');
  const { query } = useLocation();
  const applied = {
    q: query.get('q') ?? '',
    year: query.get('year') ?? '',
    subject: query.get('subject') ?? '',
    chapter: query.get('chapter') ?? '',
  };
  const page = Math.max(1, Number(query.get('page')) || 1);
  const [text, setText] = useState(applied.q);
  useEffect(() => setText(applied.q), [applied.q]);

  const taxonomy = useApi<Taxonomy>('/taxonomy');

  function go(next: Partial<typeof applied> & { page?: number }) {
    const merged = { ...applied, q: text.trim(), ...next };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v && !(k === 'page' && v === 1)) params.set(k, String(v));
    navigate(`/search${params.size ? `?${params}` : ''}`, { replace: next.page === undefined });
  }

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(applied)) if (v) params.set(k, v);
  const active = params.size > 0;
  params.set('page', String(page));
  const results = useApi<Paged<NoteCard>>(`/search?${params}`);

  const value: TaxonomyValue = { academicYearId: applied.year, subjectId: applied.subject, chapterId: applied.chapter };
  return (
    <>
      <h1 className="mb-6 font-serif text-2xl font-semibold sm:text-3xl">নোট খুঁজুন</h1>
      <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); go({}); }}>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="নোট খুঁজুন" placeholder="প্রশ্ন, টপিক, বিষয় বা অধ্যায়"
          className="min-h-12 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-4 text-base focus:border-pen" />
        <Button type="submit" aria-label="খুঁজুন"><Search className="size-5" aria-hidden /></Button>
      </form>
      <div className="mt-4">
        <TaxonomySelect data={taxonomy.data} value={value} emptyLabel="সব"
          onChange={(v) => go({ year: v.academicYearId, subject: v.subjectId, chapter: v.chapterId })} />
      </div>
      <div className="mt-6" aria-live="polite">
        {!active ? (
          <EmptyState title="কী খুঁজছেন লিখুন, অথবা একটি বর্ষ বেছে নিন">বাংলা বা ইংরেজি, দুই ভাষাতেই খোঁজা যায়।</EmptyState>
        ) : results.error ? (
          <ErrorState message={results.error.message} onRetry={results.reload} />
        ) : results.loading || !results.data ? (
          <Loading label="খোঁজা হচ্ছে…" />
        ) : results.data.items.length === 0 ? (
          <EmptyState title="এমন কোনো নোট পাওয়া যায়নি">কম শব্দ দিয়ে, অন্য বানানে বা অন্য ভাষায় খুঁজে দেখুন।</EmptyState>
        ) : (
          <>
            <NoteList notes={results.data.items} />
            <Pagination page={page} hasMore={results.data.hasMore} onChange={(p) => go({ page: p })} />
          </>
        )}
      </div>
    </>
  );
}
