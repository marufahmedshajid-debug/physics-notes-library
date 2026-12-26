import { FileText } from 'lucide-react';
import { Link } from '../utils/router';
import { formatSize } from '../utils/format';
import type { NoteCard } from '../types';

export function NoteList({ notes }: { notes: NoteCard[] }) {
  return (
    <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-white">
      {notes.map((n) => (
        <li key={n.id}>
          <Link to={`/notes/${n.id}`} className="flex gap-3 border-l-2 border-transparent px-4 py-3.5 hover:border-margin hover:bg-page/60">
            <FileText className="mt-1 size-5 shrink-0 text-pen" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-serif text-[1.05rem] font-medium leading-snug break-words">{n.question_title}</span>
              <span className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                <span>{n.year_name}</span>
                <span>{n.subject_name}</span>
                <span>{n.chapter_name}</span>
              </span>
            </span>
            <span className="shrink-0 pt-1 text-xs text-muted">{formatSize(n.file_size)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
