/**
 * Reading a PDF in the browser. There is no download address anywhere: the site hands out a short-lived "reading link"
 * that only answers byte-range requests of at most `maxRangeBytes`, and only while the note is published.
 * This file asks for that link and reads the file piece by piece, the way PDF.js needs it.
 */
import { api, ApiError } from './api';

export interface ViewerLink {
  url: string;
  /** Size of the PDF in bytes. */
  size: number;
  /** The most the server returns in one answer. */
  maxRangeBytes: number;
}

export const openViewer = (noteId: string, admin = false) =>
  api<ViewerLink>(`${admin ? '/admin' : ''}/notes/${noteId}/viewer`, { method: 'POST', json: {} });

const FETCH_FAILED = 'PDF এখন আনা যাচ্ছে না। ইন্টারনেট দেখে আবার চেষ্টা করুন।';

export class PdfSource {
  private link: ViewerLink;

  constructor(private noteId: string, private admin: boolean, link: ViewerLink) {
    this.link = link;
  }

  get size() {
    return this.link.size;
  }

  private async refresh() {
    this.link = await openViewer(this.noteId, this.admin);
  }

  private async piece(first: number, last: number, retried = false): Promise<Uint8Array> {
    let res: Response;
    try {
      res = await fetch(this.link.url, { headers: { range: `bytes=${first}-${last}` }, credentials: 'same-origin' });
    } catch {
      throw new ApiError(0, 'network', FETCH_FAILED);
    }
    if (res.status === 206) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length === 0) throw new ApiError(502, 'empty', FETCH_FAILED);
      return bytes;
    }
    // A reading link lives for minutes; a page that stays open longer simply asks for a new one.
    if (res.status === 410 && !retried) {
      await this.refresh();
      return this.piece(first, last, true);
    }
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.code ?? 'http', data?.error?.message ?? FETCH_FAILED);
  }

  /** Bytes [begin, end) of the file (end is exclusive, as in PDF.js), fetched in as many pieces as the server's limit needs. */
  async read(begin: number, end: number): Promise<Uint8Array> {
    const stop = Math.min(end, this.link.size);
    const out = new Uint8Array(Math.max(0, stop - begin));
    for (let pos = begin; pos < stop; ) {
      const bytes = await this.piece(pos, Math.min(stop - 1, pos + this.link.maxRangeBytes - 1));
      const take = Math.min(bytes.length, stop - pos);
      out.set(bytes.subarray(0, take), pos - begin);
      pos += take;
    }
    return out;
  }
}
