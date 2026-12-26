import { Component, lazy, Suspense, type ReactNode } from 'react';
import { SiteProvider } from './hooks/useSite';
import { useLocation } from './utils/router';
import { ConfirmProvider, ErrorState, Loading, ToastProvider } from './components/ui';
import { Layout } from './layouts/Layout';
import { ChapterPage, Home, NotFound, SubjectPage, YearPage } from './pages/Browse';
import { NotePage } from './pages/NotePage';
import { SearchPage } from './pages/SearchPage';
import { RequestsPage } from './pages/RequestsPage';
import { ContactPage, CopyrightPage, PrivacyPage, RemoveContentPage, TermsPage } from './pages/LegalPages';

// Visitors never download the admin code.
const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

function route(path: string): ReactNode {
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/years\/(\d+)$/))) return <YearPage id={m[1]!} />;
  if ((m = path.match(/^\/subjects\/(\d+)$/))) return <SubjectPage id={m[1]!} />;
  if ((m = path.match(/^\/chapters\/(\d+)$/))) return <ChapterPage id={m[1]!} />;
  if ((m = path.match(/^\/notes\/([\w-]+)$/))) return <NotePage key={m[1]} id={m[1]!} />;
  if (path === '/admin' || path.startsWith('/admin/')) return <AdminApp />;
  switch (path) {
    case '/': return <Home />;
    case '/search': return <SearchPage />;
    case '/requests': return <RequestsPage />;
    case '/terms': return <TermsPage />;
    case '/copyright': return <CopyrightPage />;
    case '/privacy': return <PrivacyPage />;
    case '/contact': return <ContactPage />;
    case '/remove-content': return <RemoveContentPage />;
    default: return <NotFound />;
  }
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <ErrorState message="পৃষ্ঠাটি লোড করা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।" onRetry={() => location.reload()} />;
  }
}

function Screen() {
  const { path } = useLocation();
  return (
    <Layout>
      {/* Keyed by path, so an error on one page clears when you navigate away. */}
      <Boundary key={path}>
        <Suspense fallback={<Loading />}>{route(path)}</Suspense>
      </Boundary>
    </Layout>
  );
}

export default function App() {
  return (
    <SiteProvider>
      <ToastProvider>
        <ConfirmProvider>
          <Screen />
        </ConfirmProvider>
      </ToastProvider>
    </SiteProvider>
  );
}
