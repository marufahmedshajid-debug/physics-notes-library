import type { NoteStatus, RemovalStatus, ReportStatus, RequestStatus, RequestType, SourceType } from '../types';

export const bn = (value: number | string) => String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!);

export const formatDate = (unix: number) =>
  new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }).format(unix * 1000);

export const formatDateTime = (unix: number) =>
  new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dhaka' }).format(unix * 1000);

export function formatSize(bytes: number | null): string {
  if (!bytes) return '';
  const mb = bytes / 1024 / 1024;
  if (mb >= 1024) return `${bn((mb / 1024).toFixed(2))} GB`;
  return mb >= 1 ? `${bn(mb.toFixed(1))} MB` : `${bn(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

export const SOURCE_LABELS: Record<SourceType, string> = {
  personal: 'নিজের নোট',
  textbook: 'পাঠ্যবই',
  lecture: 'শিক্ষকের লেকচার',
  online: 'অনলাইন রিসোর্স',
  website: 'শিক্ষামূলক ওয়েবসাইট',
  other: 'অন্যান্য',
};
export const NOTE_STATUS: Record<NoteStatus, string> = {
  pending: 'পর্যালোচনার অপেক্ষায়',
  approved: 'অনুমোদিত, এখনো প্রকাশ হয়নি',
  published: 'প্রকাশিত',
  rejected: 'বাতিল',
  removed: 'সরানো হয়েছে',
};
export const REPORT_STATUS: Record<ReportStatus, string> = {
  open: 'নতুন',
  reviewing: 'দেখা হচ্ছে',
  resolved: 'সমাধান হয়েছে',
  rejected: 'গ্রহণযোগ্য নয়',
};
export const REQUEST_STATUS: Record<RequestStatus, string> = {
  open: 'খোলা',
  under_review: 'বিবেচনাধীন',
  accepted: 'গৃহীত',
  rejected: 'বাতিল',
  completed: 'সম্পন্ন',
};
export const REQUEST_TYPE: Record<RequestType, string> = {
  note: 'নতুন নোট',
  suggestion: 'ওয়েবসাইট নিয়ে পরামর্শ',
  other: 'অন্যান্য',
};
export const REMOVAL_STATUS: Record<RemovalStatus, string> = {
  open: 'নতুন',
  reviewing: 'দেখা হচ্ছে',
  actioned: 'ব্যবস্থা নেওয়া হয়েছে',
  rejected: 'নাকচ',
};
