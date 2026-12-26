import { useState, type ReactNode } from 'react';
import { Atom, Menu, X } from 'lucide-react';
import { Link, useLocation } from '../utils/router';

const item = 'flex min-h-11 items-center gap-2 rounded-lg px-3 hover:bg-white/10';

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { path } = useLocation();
  const close = () => setOpen(false);

  const links = (
    <>
      <Link to="/search" onClick={close} className={item}>খুঁজুন</Link>
      <Link to="/requests" onClick={close} className={item}>নোটের অনুরোধ ও পরামর্শ</Link>
    </>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-ink text-white">
        <div className={`mx-auto flex items-center justify-between px-4 py-2 ${path.startsWith('/admin') ? 'max-w-6xl' : 'max-w-5xl'}`}>
          <Link to="/" onClick={close} className="flex min-h-11 items-center gap-2.5">
            <Atom className="size-8 text-white" aria-hidden />
            <span className="leading-tight">
              <span className="block font-serif text-lg font-semibold">ফিজিক্স নোট লাইব্রেরি</span>
              <span className="block text-[0.7rem] text-white/70">জাতীয় বিশ্ববিদ্যালয়, বাংলাদেশ</span>
            </span>
          </Link>
          <nav aria-label="প্রধান" className="hidden items-center gap-1 text-sm lg:flex">{links}</nav>
          <button type="button" className="grid size-11 place-items-center rounded-lg hover:bg-white/10 lg:hidden" aria-expanded={open} aria-label="মেনু" onClick={() => setOpen(!open)}>
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
        {open && <nav aria-label="প্রধান" className="flex flex-col gap-1 border-t border-white/10 px-3 py-3 lg:hidden">{links}</nav>}
      </header>

      <main className={`mx-auto w-full flex-1 px-4 py-6 sm:py-10 ${path.startsWith('/admin') ? 'max-w-6xl' : 'max-w-5xl'}`}>{children}</main>

      <footer className="border-t border-rule bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>সবার জন্য বিনামূল্যে</span>
          <nav aria-label="নীতিমালা" className="flex flex-wrap gap-x-5 gap-y-2">
            <Link to="/terms" className="hover:text-pen">শর্তাবলি</Link>
            <Link to="/copyright" className="hover:text-pen">কপিরাইট নীতি</Link>
            <Link to="/privacy" className="hover:text-pen">প্রাইভেসি নীতি</Link>
            <Link to="/contact" className="hover:text-pen">যোগাযোগ</Link>
            <Link to="/admin" className="hover:text-pen">অ্যাডমিন</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
