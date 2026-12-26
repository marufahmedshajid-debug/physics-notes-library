import { LogOut } from 'lucide-react';
import { AdminProvider, useAdmin } from '../../hooks/useAdmin';
import { Link, navigate, useLocation } from '../../utils/router';
import { Loading, useToast } from '../../components/ui';
import { NotFound } from '../Browse';
import { AdminAllNotes, AdminUploads } from './AdminNotes';
import { AdminUpload } from './AdminUpload';
import { AdminStatus } from './AdminStatus';
import { AdminRemovals, AdminReports, AdminRequests } from './AdminCommunity';
import { AdminActivity, AdminChapters, AdminDashboard, AdminSubjects } from './AdminManage';
import { AdminAccount, AdminLogin } from './AdminAccount';

const pages = [
  ['/admin', 'ড্যাশবোর্ড', AdminDashboard],
  ['/admin/upload', 'PDF আপলোড', AdminUpload],
  ['/admin/uploads', 'পর্যালোচনা', AdminUploads],
  ['/admin/notes', 'সব PDF', AdminAllNotes],
  ['/admin/reports', 'রিপোর্ট', AdminReports],
  ['/admin/requests', 'অনুরোধ', AdminRequests],
  ['/admin/removal-requests', 'সরানোর অনুরোধ', AdminRemovals],
  ['/admin/subjects', 'বর্ষ ও বিষয়', AdminSubjects],
  ['/admin/chapters', 'অধ্যায়', AdminChapters],
  ['/admin/activity', 'কার্যক্রম', AdminActivity],
  ['/admin/status', 'সিস্টেম অবস্থা', AdminStatus],
  ['/admin/account', 'আমার অ্যাকাউন্ট', AdminAccount],
] as const;

/** Whether to show the sign-in or the pages is only a display decision. Every admin API call is authorised again on the server. */
function Gate() {
  const { admin, loading, signOut } = useAdmin();
  const toast = useToast();
  const { path } = useLocation();
  if (loading) return <Loading />;
  if (!admin) return <AdminLogin next={path === '/admin/login' ? '/admin' : path} />;
  if (path === '/admin/login') {
    navigate('/admin');
    return null;
  }
  const page = pages.find(([p]) => p === path);
  if (!page) return <NotFound />;
  const Page = page[2];

  async function logout() {
    try {
      await signOut();
      toast('লগআউট করা হয়েছে');
      navigate('/admin');
    } catch {
      toast('লগআউট করা যায়নি। আবার চেষ্টা করুন।', 'error');
    }
  }

  return (
    <div className="lg:grid lg:grid-cols-[12rem_1fr] lg:gap-8">
      <nav aria-label="অ্যাডমিন" className="mb-5 flex gap-2 overflow-x-auto pb-1 lg:mb-0 lg:flex-col lg:gap-1">
        {pages.map(([p, label]) => (
          <Link key={p} to={p} aria-current={p === path ? 'page' : undefined}
            className="shrink-0 rounded-lg border border-rule bg-white px-3 py-2 text-sm aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-white lg:border-transparent lg:bg-transparent">{label}</Link>
        ))}
        <button type="button" onClick={logout} className="flex shrink-0 items-center gap-2 rounded-lg border border-rule bg-white px-3 py-2 text-sm lg:border-transparent lg:bg-transparent">
          <LogOut className="size-4" aria-hidden />লগআউট
        </button>
      </nav>
      <div className="min-w-0"><Page /></div>
    </div>
  );
}

export default function AdminApp() {
  return (
    <AdminProvider>
      <Gate />
    </AdminProvider>
  );
}
