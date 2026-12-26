import { useState, type FormEvent } from 'react';
import { useTitle } from '../../hooks/useApi';
import { useAdmin } from '../../hooks/useAdmin';
import { changeAdminPassword } from '../../services/admin-auth';
import type { ApiError } from '../../services/api';
import { Button, Input, Notice, useToast } from '../../components/ui';
import { navigate } from '../../utils/router';

/** The only sign-in on the site. Administrators get their account from the command line; nobody can register here. */
export function AdminLogin({ next }: { next: string }) {
  useTitle('অ্যাডমিন লগইন');
  const { signIn } = useAdmin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      navigate(next);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-sm rounded-2xl border border-rule bg-white p-6 sm:p-8">
      <h1 className="font-serif text-2xl font-semibold">অ্যাডমিন লগইন</h1>
      <p className="mt-2 mb-5 text-sm text-muted">এই অংশ শুধু সাইটের অ্যাডমিনদের জন্য। পাঠকদের পড়তে কোনো লগইন লাগে না।</p>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Input label="ইমেইল" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="পাসওয়ার্ড" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" loading={busy} disabled={!email || !password}>লগইন</Button>
      </form>
    </div>
  );
}

export function AdminAccount() {
  useTitle('আমার অ্যাকাউন্ট');
  const { admin } = useAdmin();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', again: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    if (form.newPassword !== form.again) return setErrors({ again: 'দুটি পাসওয়ার্ড মেলেনি' });
    setBusy(true);
    try {
      await changeAdminPassword(form.currentPassword, form.newPassword);
      setForm({ currentPassword: '', newPassword: '', again: '' });
      toast('পাসওয়ার্ড বদলানো হয়েছে। অন্য ডিভাইসে লগআউট হয়ে গেছে।');
    } catch (err) {
      const apiErr = err as ApiError;
      setErrors(Object.keys(apiErr.fields).length ? apiErr.fields : { currentPassword: apiErr.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-md">
      <h1 className="font-serif text-2xl font-semibold">আমার অ্যাকাউন্ট</h1>
      <p className="mt-2 text-sm text-muted">{admin?.name} · {admin?.email}</p>
      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        <Input label="বর্তমান পাসওয়ার্ড" type="password" autoComplete="current-password" value={form.currentPassword} onChange={set('currentPassword')} error={errors.currentPassword} />
        <Input label="নতুন পাসওয়ার্ড" type="password" autoComplete="new-password" hint="কমপক্ষে ১২ অক্ষর।" value={form.newPassword} onChange={set('newPassword')} error={errors.newPassword} />
        <Input label="নতুন পাসওয়ার্ড আবার" type="password" autoComplete="new-password" value={form.again} onChange={set('again')} error={errors.again} />
        <Button type="submit" loading={busy}>পাসওয়ার্ড বদলান</Button>
      </form>
      <p className="mt-6 text-sm text-muted">নতুন অ্যাডমিন যোগ করতে বা ভুলে যাওয়া পাসওয়ার্ড বদলাতে সার্ভারে <code>npm run admin</code> কমান্ড ব্যবহার করুন (README দেখুন)।</p>
    </div>
  );
}
