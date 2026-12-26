import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { GlobalWorkerOptions, PDFDataRangeTransport, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Maximize, Minimize, MoveHorizontal, RectangleVertical, ZoomIn, ZoomOut } from 'lucide-react';
import { ErrorState, Loading } from './ui';
import { bn } from '../utils/format';
import { openViewer, PdfSource } from '../services/viewer';
import type { ApiError } from '../services/api';

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Lets PDF.js read the file through the site's piece-by-piece reading link instead of one plain request for the
 * whole file (which the server refuses). PDF.js asks for byte ranges; each is answered with exactly one chunk.
 */
class SiteTransport extends PDFDataRangeTransport {
  constructor(private source: PdfSource, first: Uint8Array, private onFail: (err: unknown) => void) {
    super(source.size, first, first.length >= source.size);
  }
  requestDataRange(begin: number, end: number) {
    this.source.read(begin, end).then((chunk) => this.onDataRange(begin, chunk), this.onFail);
  }
}

type Fit = 'width' | 'page' | 'custom';

function Page({ doc, num, width, root }: { doc: PDFDocumentProxy; num: number; width: number; root: RefObject<HTMLDivElement | null> }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(num === 1);
  const [ratio, setRatio] = useState(1.414);

  // Only pages close to the viewport hold a canvas, which keeps memory low on phones.
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: root.current, rootMargin: '900px 0px' });
    observer.observe(holder.current!);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !width) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    doc.getPage(num).then((page) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const viewport = page.getViewport({ scale: (width / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      task.promise.then(() => canvas.setAttribute('data-rendered', 'true')).catch(() => {});
    }).catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, num, width, near]);

  return (
    <div ref={holder} data-page={num} className="mx-auto mb-3 bg-white shadow-sm" style={{ width, height: width * ratio }}>
      {near && <canvas key={width} ref={canvasRef} draggable={false} className="block size-full" />}
    </div>
  );
}

const toolButton = 'grid size-10 shrink-0 place-items-center rounded-lg hover:bg-white/15 disabled:opacity-40 aria-pressed:bg-white/20';

/**
 * The reader. Pages are drawn on canvases (no text layer, no <embed>, no <iframe>), and nothing on screen offers to save
 * or print the file. That is a courtesy, not protection: a person who can read the pages can always photograph the screen.
 */
export default function PdfViewer({ noteId, admin = false }: { noteId: string; admin?: boolean }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fit, setFit] = useState<Fit>('width');
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [firstRatio, setFirstRatio] = useState(1.414);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [full, setFull] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const nativeFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled === true;

  useEffect(() => {
    setDoc(null);
    setFailed(null);
    let cancelled = false;
    let task: ReturnType<typeof getDocument> | undefined;
    const fail = (err: unknown) => {
      if (cancelled) return;
      const e = err as Partial<ApiError>;
      setFailed(e.status === 404 ? 'এই নোটটি এখন পড়ার জন্য খোলা নেই।' : e.message || 'PDF টি খোলা যায়নি। আবার চেষ্টা করুন।');
      void task?.destroy();
    };
    (async () => {
      const link = await openViewer(noteId, admin);
      const source = new PdfSource(noteId, admin, link);
      const first = await source.read(0, Math.min(link.size, link.maxRangeBytes));
      if (cancelled) return;
      task = getDocument({
        range: new SiteTransport(source, first, fail),
        // One request per chunk. A bigger chunk means fewer API calls and fewer storage reads per view (pdf.js often reads most of a scanned file anyway).
        rangeChunkSize: Math.min(link.maxRangeBytes, 1024 * 1024),
        disableAutoFetch: true,
        wasmUrl: '/pdfjs/wasm/',
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
      });
      const d = await task.promise;
      if (cancelled) return;
      const p1 = await d.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      setFirstRatio(vp.height / vp.width);
      setDoc(d);
    })().catch(fail);
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [attempt, noteId, admin]);

  // Size of the scrolling area, so "fit width" and "fit page" know what to fit.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let timer = 0;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(measure, 120);
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [doc, full]);

  // Full screen: the browser's own mode where it exists (not on iPhone), otherwise a layer that covers the page.
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === shell.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    if (!full || nativeFullscreen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [full, nativeFullscreen]);
  const toggleFull = () => {
    if (nativeFullscreen) {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void shell.current?.requestFullscreen().catch(() => setFull(true));
    } else {
      setFull((f) => !f);
    }
  };

  const pad = 16;
  const maxWidth = full ? 1600 : 900;
  const fitWidth = Math.max(120, Math.min(size.w - pad, maxWidth));
  const fitPage = Math.max(120, Math.min(fitWidth, (size.h - pad) / firstRatio));
  const pageWidth = Math.round(fit === 'width' ? fitWidth : fit === 'page' ? fitPage : fitWidth * zoom);
  const factor = fitWidth > 0 ? pageWidth / fitWidth : 1;

  const total = doc?.numPages ?? 0;
  const goTo = useCallback((n: number, smooth = true) => {
    const el = box.current;
    const target = el?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && target) el.scrollTo({ top: target.offsetTop - 8, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // Keep the reader on the same page when the zoom or the window size changes.
  const keep = useRef(1);
  keep.current = current;
  useEffect(() => {
    if (doc && pageWidth > 0) requestAnimationFrame(() => goTo(keep.current, false));
  }, [pageWidth, doc, goTo]);

  useEffect(() => setPageInput(String(current)), [current]);

  if (failed) return <ErrorState message={failed} onRetry={() => setAttempt((a) => a + 1)} />;
  if (!doc) return <Loading label="PDF লোড হচ্ছে…" />;

  const onScroll = () => {
    const el = box.current!;
    const line = el.scrollTop + el.clientHeight * 0.4;
    let page = 1;
    for (const node of el.querySelectorAll<HTMLElement>('[data-page]')) {
      if (node.offsetTop <= line) page = Number(node.dataset.page);
    }
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) page = total;
    setCurrent(page);
  };
  const setZoomBy = (delta: number) => {
    setZoom(Math.min(3, Math.max(0.5, Math.round((factor + delta) * 100) / 100)));
    setFit('custom');
  };
  const jump = () => {
    const n = Math.min(total, Math.max(1, Math.floor(Number(pageInput)) || current));
    setPageInput(String(n));
    goTo(n);
  };

  return (
    <div className="pdf-viewer">
      <div
        ref={shell}
        data-testid="pdf-shell"
        className={`flex flex-col overflow-hidden bg-slate-200 select-none ${full ? 'fixed inset-0 z-50 h-dvh' : 'rounded-xl border border-rule'}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 bg-ink px-2 py-1 text-white">
          <div className="flex items-center">
            <button type="button" className={toolButton} aria-label="আগের পৃষ্ঠা" disabled={current <= 1} onClick={() => goTo(current - 1)}><ChevronLeft className="size-5" /></button>
            <label className="flex items-center gap-1 text-sm">
              <span className="sr-only">পৃষ্ঠা নম্বর</span>
              <input
                type="number" inputMode="numeric" min={1} max={total} value={pageInput} data-testid="pdf-page-input"
                onChange={(e) => setPageInput(e.target.value)} onBlur={jump} onKeyDown={(e) => e.key === 'Enter' && jump()}
                className="h-8 w-12 rounded bg-white/15 text-center text-white [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span data-testid="pdf-pages">/ {bn(total)}</span>
            </label>
            <button type="button" className={toolButton} aria-label="পরের পৃষ্ঠা" disabled={current >= total} onClick={() => goTo(current + 1)}><ChevronRight className="size-5" /></button>
          </div>
          <div className="flex items-center">
            <button type="button" className={toolButton} aria-label="ছোট করুন" disabled={factor <= 0.5} onClick={() => setZoomBy(-0.25)}><ZoomOut className="size-5" /></button>
            <span className="min-w-12 text-center text-sm" data-testid="pdf-zoom">{bn(Math.round(factor * 100))}%</span>
            <button type="button" className={toolButton} aria-label="বড় করুন" disabled={factor >= 3} onClick={() => setZoomBy(0.25)}><ZoomIn className="size-5" /></button>
            <button type="button" className={toolButton} aria-label="প্রস্থ অনুযায়ী ফিট" aria-pressed={fit === 'width'} data-testid="pdf-fit-width" onClick={() => setFit('width')}><MoveHorizontal className="size-5" /></button>
            <button type="button" className={toolButton} aria-label="পুরো পৃষ্ঠা ফিট" aria-pressed={fit === 'page'} data-testid="pdf-fit-page" onClick={() => setFit('page')}><RectangleVertical className="size-5" /></button>
            <button type="button" className={toolButton} aria-label={full ? 'ফুলস্ক্রিন বন্ধ' : 'ফুলস্ক্রিন'} aria-pressed={full} data-testid="pdf-fullscreen" onClick={toggleFull}>
              {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
            </button>
          </div>
        </div>
        <div
          ref={box} onScroll={onScroll} onContextMenu={(e) => e.preventDefault()} data-testid="pdf-scroll"
          className={`relative overflow-auto p-2 ${full ? 'min-h-0 flex-1' : ''}`} style={full ? undefined : { height: '78dvh' }}
        >
          {pageWidth > 0 && Array.from({ length: total }, (_, i) => <Page key={i} doc={doc} num={i + 1} width={pageWidth} root={box} />)}
        </div>
      </div>
      <p className="mt-3 hidden print:block">এই নোট ছাপা বা সংরক্ষণের জন্য নয়। ওয়েবসাইটে অনলাইনে পড়ুন।</p>
    </div>
  );
}
