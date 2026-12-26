import { z } from 'zod';

const text = (label: string, max: number) =>
  z
    .string({ required_error: `${label} লিখুন`, invalid_type_error: `${label} লিখুন` })
    .trim()
    .min(1, `${label} লিখুন`)
    .max(max, `${label} সর্বোচ্চ ${max} অক্ষর হতে পারে`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `সর্বোচ্চ ${max} অক্ষর`)
    .nullish()
    .transform((v) => v || null);

const email = z.string().trim().toLowerCase().max(254).email('সঠিক ইমেইল দিন');
const id = z.coerce.number().int().positive('নির্বাচন করুন');
const captchaToken = z.string().max(2048).nullish();
/** Hidden form field that people never see; bots fill it in. */
const website = z.string().max(200).nullish();

const noteFields = {
  noteTitle: text('নোটের শিরোনাম', 200),
  questionTitle: text('প্রশ্ন', 500),
  academicYearId: id,
  subjectId: id,
  chapterId: id,
  topic: text('টপিক', 200),
  sourceType: z.enum(['personal', 'textbook', 'lecture', 'online', 'website', 'other'], {
    errorMap: () => ({ message: 'উৎসের ধরন নির্বাচন করুন' }),
  }),
  sourceDetails: text('বই/উৎসের তথ্য', 500),
  referenceDetails: text('রেফারেন্স', 1000),
  paperCode: optionalText(50),
  originalAuthor: optionalText(200),
  collegeName: text('কলেজের নাম', 200),
};

const fileFields = {
  fileName: z.string().trim().min(1, 'ফাইল নির্বাচন করুন').max(300).regex(/\.pdf$/i, 'শুধু PDF ফাইল দেওয়া যাবে'),
  fileSize: z.coerce.number().int().positive('ফাইল খালি'),
  sha256: z.string().toLowerCase().regex(/^[0-9a-f]{64}$/, 'ফাইলের checksum পাওয়া যায়নি'),
};
/** Admin upload, step 1: metadata plus the size and SHA-256 of the file the browser is about to send. */
export const createUpload = z.object({ ...noteFields, ...fileFields, allowDuplicate: z.boolean().optional() });
export const replaceFile = z.object({ ...fileFields, allowDuplicate: z.boolean().optional() });
export const editNote = z.object(noteFields);
export const rejectNote = z.object({ reason: text('কারণ', 500) });

export const reportFields = z.object({
  description: optionalText(2000),
  imageType: z.enum(['image/png', 'image/jpeg', 'image/webp']).nullish(),
  captchaToken,
  website,
}).strict();

export const createRequest = z
  .object({
    type: z.enum(['note', 'suggestion', 'other']),
    academicYearId: z.coerce.number().int().positive().nullish(),
    subject: optionalText(200),
    chapter: optionalText(200),
    topic: text('বিষয়বস্তু', 500),
    description: text('বিবরণ', 2000),
    captchaToken,
    website,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.type !== 'note') return;
    if (!v.academicYearId) ctx.addIssue({ code: 'custom', path: ['academicYearId'], message: 'বর্ষ নির্বাচন করুন' });
    if (!v.subject) ctx.addIssue({ code: 'custom', path: ['subject'], message: 'বিষয়ের নাম লিখুন' });
    if (!v.chapter) ctx.addIssue({ code: 'custom', path: ['chapter'], message: 'অধ্যায়ের নাম লিখুন' });
  });

export const removalRequest = z.object({
  name: text('নাম', 150),
  email,
  noteReference: text('PDF-এর নাম বা লিংক', 500),
  reason: text('কারণ', 3000),
  evidence: text('প্রমাণ বা স্বত্বের তথ্য', 3000),
  captchaToken,
  website,
}).strict();

export const updateReport = z.object({ status: z.enum(['open', 'reviewing', 'resolved', 'rejected']) });
export const updateRequest = z.object({
  status: z.enum(['open', 'under_review', 'accepted', 'rejected', 'completed']),
  linkedNoteId: z.string().max(100).nullish().transform((v) => v || null),
});
export const updateRemoval = z.object({
  status: z.enum(['open', 'reviewing', 'actioned', 'rejected']),
  adminNote: optionalText(2000),
});

const sortOrder = z.coerce.number().int().min(0).max(100000).default(0);
export const yearBody = z.object({ name: text('বর্ষের নাম', 100), sortOrder });
export const subjectBody = z.object({ academicYearId: id, name: text('বিষয়ের নাম', 200), sortOrder });
export const chapterBody = z.object({ subjectId: id, name: text('অধ্যায়ের নাম', 200), sortOrder });

export type NoteInput = z.infer<typeof editNote>;
