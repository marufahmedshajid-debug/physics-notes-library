import { Select } from './ui';
import type { Taxonomy } from '../types';

export interface TaxonomyValue {
  academicYearId: string;
  subjectId: string;
  chapterId: string;
}

/** Cascading year -> subject -> chapter selects. Changing a parent clears its children. */
export function TaxonomySelect({ data, value, onChange, errors = {}, emptyLabel = 'নির্বাচন করুন' }: {
  data: Taxonomy | undefined;
  value: TaxonomyValue;
  onChange: (value: TaxonomyValue) => void;
  errors?: Record<string, string>;
  emptyLabel?: string;
}) {
  const subjects = data?.subjects.filter((s) => String(s.academic_year_id) === value.academicYearId) ?? [];
  const chapters = data?.chapters.filter((c) => String(c.subject_id) === value.subjectId) ?? [];
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Select label="বর্ষ" error={errors.academicYearId} value={value.academicYearId} disabled={!data}
        onChange={(e) => onChange({ academicYearId: e.target.value, subjectId: '', chapterId: '' })}>
        <option value="">{emptyLabel}</option>
        {data?.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
      </Select>
      <Select label="বিষয়" error={errors.subjectId} value={value.subjectId} disabled={!value.academicYearId}
        onChange={(e) => onChange({ ...value, subjectId: e.target.value, chapterId: '' })}>
        <option value="">{emptyLabel}</option>
        {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      <Select label="অধ্যায়" error={errors.chapterId} value={value.chapterId} disabled={!value.subjectId}
        onChange={(e) => onChange({ ...value, chapterId: e.target.value })}>
        <option value="">{emptyLabel}</option>
        {chapters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </div>
  );
}
