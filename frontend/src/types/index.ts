export type NoteStatus = 'pending' | 'approved' | 'published' | 'rejected' | 'removed';
export type ReportStatus = 'open' | 'reviewing' | 'resolved' | 'rejected';
export type RequestStatus = 'open' | 'under_review' | 'accepted' | 'rejected' | 'completed';
export type RequestType = 'note' | 'suggestion' | 'other';
export type RemovalStatus = 'open' | 'reviewing' | 'actioned' | 'rejected';
export type SourceType = 'personal' | 'textbook' | 'lecture' | 'online' | 'website' | 'other';

export interface Paged<T> {
  items: T[];
  page: number;
  hasMore: boolean;
}

/** The signed-in administrator. Students have no accounts. */
export interface AdminUser {
  id: string;
  email: string;
  name: string;
}

export type CaptchaMode = 'turnstile' | 'off' | 'unavailable';

export interface AppConfig {
  /** `turnstile`: show the Cloudflare check. `off`: development only. `unavailable`: the site owner has not set it up, so public forms are closed. */
  captcha: { mode: CaptchaMode; siteKey: string };
  contactEmail: string;
  maxPdfMb: number;
  reportImageMaxKb: number;
}

export interface Year {
  id: number;
  name: string;
  sort_order: number;
}
export interface Taxonomy {
  years: Year[];
  subjects: { id: number; academic_year_id: number; name: string; sort_order: number }[];
  chapters: { id: number; subject_id: number; name: string; sort_order: number }[];
}

export interface NoteCard {
  id: string;
  note_title: string;
  question_title: string;
  topic: string;
  file_size: number | null;
  published_at: number | null;
  subject_name: string;
  chapter_name: string;
  year_name: string;
}

export interface NoteDetail extends NoteCard {
  academic_year_id: number;
  subject_id: number;
  chapter_id: number;
  paper_code: string | null;
  source_type: SourceType;
  source_details: string;
  reference_details: string;
  original_author: string | null;
  college_name: string;
  created_at: number;
  uploaded_by: string;
}

export interface AdminNote extends NoteCard {
  academic_year_id: number;
  subject_id: number;
  chapter_id: number;
  paper_code: string | null;
  source_type: SourceType;
  source_details: string;
  reference_details: string;
  original_author: string | null;
  college_name: string;
  created_at: number;
  status: NoteStatus;
  reject_reason: string | null;
  has_file: boolean;
  has_pending: boolean;
  view_count: number;
  uploaded_by: string;
}

export interface NoteRequest {
  id: string;
  type: RequestType;
  subject: string | null;
  chapter: string | null;
  topic: string;
  description: string;
  status: RequestStatus;
  vote_count: number;
  created_at: number;
  year_name: string | null;
  linked_note_id: string | null;
  voted: boolean;
}
