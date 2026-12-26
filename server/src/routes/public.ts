import { json, notFound, paged, pageParam, PAGE_SIZE, type Router } from '../lib/http.js';
import { captchaInfo } from '../services/guard.js';
import { searchTokens } from '../services/search.js';

export const CARD_COLUMNS = `n.id, n.note_title, n.question_title, n.topic, n.file_size, n.published_at,
  s.name AS subject_name, c.name AS chapter_name, y.name AS year_name`;
export const CARD_FROM = `notes n JOIN subjects s ON s.id = n.subject_id
  JOIN chapters c ON c.id = n.chapter_id JOIN academic_years y ON y.id = n.academic_year_id`;

export const intId = (raw: string) => {
  if (!/^\d{1,9}$/.test(raw)) throw notFound();
  return Number(raw);
};

export function publicRoutes(r: Router) {
  r.add('GET', '/api/config', 'public', async (c) =>
    json({
      captcha: captchaInfo(c.cfg),
      contactEmail: c.cfg.contactEmail,
      maxPdfMb: Math.floor(c.cfg.maxPdfBytes / 1024 / 1024),
      reportImageMaxKb: Math.floor(c.cfg.reportImageMaxBytes / 1024),
    }),
  );

  r.add('GET', '/api/years', 'public', async (c) => {
    const { rows } = await c.db.query('SELECT id, name, sort_order FROM academic_years ORDER BY sort_order, id');
    return json({ items: rows });
  });

  r.add('GET', '/api/years/:id', 'public', async (c) => {
    const id = intId(c.params.id!);
    const year = (await c.db.query('SELECT id, name FROM academic_years WHERE id = $1', [id])).rows[0];
    if (!year) throw notFound();
    const { rows } = await c.db.query(
      `SELECT s.id, s.name,
              (SELECT COUNT(*)::int FROM notes n WHERE n.subject_id = s.id AND n.status = 'published') AS note_count
         FROM subjects s WHERE s.academic_year_id = $1 ORDER BY s.sort_order, s.name`, [id]);
    return json({ year, subjects: rows });
  });

  r.add('GET', '/api/subjects/:id', 'public', async (c) => {
    const id = intId(c.params.id!);
    const subject = (await c.db.query(
      `SELECT s.id, s.name, y.id AS year_id, y.name AS year_name
         FROM subjects s JOIN academic_years y ON y.id = s.academic_year_id WHERE s.id = $1`, [id])).rows[0];
    if (!subject) throw notFound();
    const { rows } = await c.db.query(
      `SELECT c.id, c.name,
              (SELECT COUNT(*)::int FROM notes n WHERE n.chapter_id = c.id AND n.status = 'published') AS note_count
         FROM chapters c WHERE c.subject_id = $1 ORDER BY c.sort_order, c.name`, [id]);
    return json({ subject, chapters: rows });
  });

  r.add('GET', '/api/chapters/:id', 'public', async (c) => {
    const id = intId(c.params.id!);
    const chapter = (await c.db.query(
      `SELECT c.id, c.name, s.id AS subject_id, s.name AS subject_name, y.id AS year_id, y.name AS year_name
         FROM chapters c JOIN subjects s ON s.id = c.subject_id JOIN academic_years y ON y.id = s.academic_year_id
        WHERE c.id = $1`, [id])).rows[0];
    if (!chapter) throw notFound();
    const page = pageParam(c.url);
    const { rows } = await c.db.query(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
        WHERE n.chapter_id = $1 AND n.status = 'published'
        ORDER BY n.published_at DESC, n.id LIMIT $2 OFFSET $3`, [id, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
    return json({ chapter, notes: paged(rows, page) });
  });

  r.add('GET', '/api/home', 'public', async (c) => {
    const years = await c.db.query('SELECT id, name, sort_order FROM academic_years ORDER BY sort_order, id');
    const recent = await c.db.query(`SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} WHERE n.status = 'published' ORDER BY n.published_at DESC, n.id LIMIT 6`);
    const popular = await c.db.query(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
        WHERE n.status = 'published' AND n.view_count > 0
        ORDER BY n.view_count DESC, n.id LIMIT 6`);
    return json({ years: years.rows, recent: recent.rows, popular: popular.rows });
  });

  /** Data for the cascading year -> subject -> chapter selects. */
  r.add('GET', '/api/taxonomy', 'public', async (c) => {
    const [years, subjects, chapters] = [
      await c.db.query('SELECT id, name, sort_order FROM academic_years ORDER BY sort_order, id'),
      await c.db.query('SELECT id, academic_year_id, name, sort_order FROM subjects ORDER BY sort_order, name'),
      await c.db.query('SELECT id, subject_id, name, sort_order FROM chapters ORDER BY sort_order, name'),
    ];
    return json({ years: years.rows, subjects: subjects.rows, chapters: chapters.rows });
  });

  r.add('GET', '/api/search', 'public', async (c) => {
    const tokens = searchTokens((c.url.searchParams.get('q') ?? '').slice(0, 200));
    const where = ["n.status = 'published'"];
    const args: unknown[] = [];
    const arg = (v: unknown) => (args.push(v), `$${args.length}`);
    // strpos() rather than LIKE: no wildcard escaping needed.
    for (const t of tokens) where.push(`strpos(n.search_full, ${arg(t)}) > 0`);
    for (const [param, column] of [['year', 'academic_year_id'], ['subject', 'subject_id'], ['chapter', 'chapter_id']] as const) {
      const v = c.url.searchParams.get(param);
      if (v && /^\d{1,9}$/.test(v)) where.push(`n.${column} = ${arg(Number(v))}`);
    }
    const page = pageParam(c.url);
    if (args.length === 0) return json(paged([], page));
    const { rows } = await c.db.query(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
        WHERE ${where.join(' AND ')}
        ORDER BY n.published_at DESC, n.id LIMIT ${arg(PAGE_SIZE + 1)} OFFSET ${arg((page - 1) * PAGE_SIZE)}`, args);
    return json(paged(rows, page));
  });

  /** Metadata of a published note is public. The PDF is read piece by piece through routes/files.ts. */
  r.add('GET', '/api/notes/:id', 'public', async (c) => {
    const note = (await c.db.query(
      `SELECT ${CARD_COLUMNS}, n.academic_year_id, n.subject_id, n.chapter_id, n.paper_code, n.source_type,
              n.source_details, n.reference_details, n.original_author, n.college_name, n.created_at,
              n.view_count, n.uploaded_by_name AS uploaded_by
         FROM ${CARD_FROM}
        WHERE n.id = $1 AND n.status = 'published'`, [c.params.id])).rows[0];
    if (!note) throw notFound();
    return json({ note });
  });
}
