import { useState, type FormEvent, type ReactNode } from 'react';
import { useTitle } from '../hooks/useApi';
import { useSite } from '../hooks/useSite';
import { api, ApiError } from '../services/api';
import { Link } from '../utils/router';
import { Button, Input, Notice, Textarea } from '../components/ui';
import { Honeypot, Turnstile, useCaptcha } from '../components/Turnstile';

function Doc({ title, children }: { title: string; children: ReactNode }) {
  useTitle(title);
  return (
    <article className="mx-auto max-w-2xl rounded-2xl border border-rule bg-white p-6 leading-relaxed sm:p-9 [&_h2]:mt-7 [&_h2]:mb-2 [&_h2]:font-serif [&_h2]:text-lg [&_h2]:font-semibold [&_li]:mt-1 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-6">
      <h1 className="font-serif text-2xl font-semibold">{title}</h1>
      {children}
    </article>
  );
}

export function TermsPage() {
  return (
    <Doc title="শর্তাবলি">
      <p>এই সাইট জাতীয় বিশ্ববিদ্যালয়ের পদার্থবিজ্ঞানের শিক্ষার্থীদের জন্য একটি বিনামূল্যের নোট লাইব্রেরি। এটি জাতীয় বিশ্ববিদ্যালয়ের অফিসিয়াল ওয়েবসাইট নয় এবং বিশ্ববিদ্যালয় এর বিষয়বস্তু অনুমোদন করে না।</p>
      <h2>সাইট ব্যবহার</h2>
      <ul>
        <li>নোট পড়তে, ভুল রিপোর্ট করতে, নোট চাইতে, পরামর্শ দিতে ও ভোট দিতে কোনো অ্যাকাউন্ট বা লগইন লাগে না।</li>
        <li>প্রকাশিত নোটের PDF সাইটের ভেতরেই পড়তে হয়। PDF ডাউনলোড করা যায় না এবং ডাউনলোড বা প্রিন্টের কোনো বোতাম নেই।</li>
        <li>নোট শুধু ব্যক্তিগত পড়াশোনার জন্য। এগুলো কপি করে অন্যত্র ছড়ানো যাবে না।</li>
        <li>স্প্যাম, অপমানজনক লেখা, ভুয়া তথ্য বা সাইটের ক্ষতি করার চেষ্টা করা যাবে না।</li>
      </ul>
      <h2>প্রকাশিত নোট</h2>
      <ul>
        <li>শুধু অ্যাডমিন নোট আপলোড ও প্রকাশ করেন।</li>
        <li>অ্যাডমিন যেকোনো নোট সংশোধন করতে বা প্রকাশের পর সরিয়ে নিতে পারেন।</li>
        <li>PDF দেখার জন্য ব্রাউজার একটি অল্প সময়ের গোপন লিংক পায়, যা শুধু সাইটের ভেতরের ভিউয়ারে কাজ করে। মূল ফাইলের কোনো স্থায়ী বা সরাসরি লিংক নেই।</li>
        <li>স্ক্রিনশট বা অন্য উপায়ে পড়া অংশ কপি করা সম্পূর্ণ আটকানো সম্ভব নয়। আমরা কোনো পূর্ণ কপি-সুরক্ষার দাবি করি না।</li>
      </ul>
      <h2>নির্ভুলতা</h2>
      <p>নোটগুলো বিভিন্ন শিক্ষার্থী ও উৎস থেকে আসে। পর্যালোচনার পরও এতে ভুল থাকতে পারে, এবং পরীক্ষার ফলাফলের কোনো নিশ্চয়তা দেওয়া হয় না। গুরুত্বপূর্ণ বিষয় পাঠ্যবই ও শিক্ষকের সঙ্গে মিলিয়ে নিন।</p>
      <h2>পরিবর্তন</h2>
      <p>এই শর্তাবলি সময়ে সময়ে হালনাগাদ হতে পারে।</p>
    </Doc>
  );
}

export function CopyrightPage() {
  return (
    <Doc title="কপিরাইট নীতি">
      <p>লেখক ও প্রকাশকদের অধিকারকে আমরা গুরুত্ব দিই।</p>
      <h2>কী প্রকাশ করা হয় না</h2>
      <p>অনুমতি ছাড়া কপিরাইটযুক্ত বই, গাইড, প্রকাশিত নোট বা অন্য কারও কাজ প্রকাশ করা হয় না।</p>
      <h2>রেফারেন্স মানেই অনুমতি নয়</h2>
      <p>বই, লেখক বা ওয়েবসাইটের নাম উল্লেখ করলেই সেই লেখা পুনর্বিতরণের অধিকার পাওয়া যায় না।</p>
      <h2>মূল লেখক ও আপলোডকারী</h2>
      <p>যিনি আপলোড করেছেন তিনি সবসময় মূল লেখক নন। এজন্য প্রতিটি নোটে “মূল লেখক” ও “আপলোড করেছেন” আলাদা দেখানো হয়।</p>
      <h2>আপত্তি থাকলে</h2>
      <p>আপনি যদি মনে করেন কোনো নোট আপনার অধিকার ক্ষুণ্ন করছে, <Link to="/remove-content" className="text-pen underline">সরানোর অনুরোধ পাঠান</Link>। অ্যাডমিন অনুরোধটি পর্যালোচনা করে প্রয়োজন হলে নোটটি সরিয়ে নিতে পারেন।</p>
      <p className="text-sm text-muted">এই পৃষ্ঠাটি সাধারণ তথ্যের জন্য; এটি আইনি পরামর্শ নয়।</p>
    </Doc>
  );
}

export function PrivacyPage() {
  return (
    <Doc title="প্রাইভেসি নীতি">
      <h2>অ্যাকাউন্ট নেই</h2>
      <p>এই সাইটে ছাত্রছাত্রীদের কোনো রেজিস্ট্রেশন বা লগইন নেই। নোট পড়তে আপনার নাম, ইমেইল বা পাসওয়ার্ড লাগে না এবং আমরা তা রাখিও না।</p>
      <h2>কী রাখা হয়</h2>
      <ul>
        <li>কোন নোট কতবার পড়া হয়েছে তার মোট সংখ্যা। একই ব্রাউজার থেকে এক ঘণ্টায় একবারই গোনা হয়।</li>
        <li>আপনি ভুল রিপোর্ট, নোটের অনুরোধ, পরামর্শ বা সরানোর অনুরোধ পাঠালে আপনার লেখা (এবং রিপোর্টের সঙ্গে দেওয়া স্ক্রিনশট)। সরানোর অনুরোধে আপনার দেওয়া নাম ও ইমেইলও থাকে।</li>
        <li>অনুরোধে ভোট দিলে ব্রাউজারে একটি এলোমেলো পরিচয়ের কুকি (pn_dev) বসে। সার্ভারে শুধু তার একটি একমুখী হ্যাশ থাকে, যাতে একই ব্রাউজার একই অনুরোধে দুইবার ভোট দিতে না পারে। এতে আপনার নাম, ইমেইল বা আইপি ঠিকানা যুক্ত হয় না। কুকি মুছে ফেললে আবার ভোট দেওয়া সম্ভব; এটি সীমাবদ্ধ করতে স্প্যাম যাচাই ও রেট সীমা আছে।</li>
      </ul>
      <h2>কী অন্যরা দেখতে পায়</h2>
      <p>প্রকাশিত নোটে আপলোডকারীর নাম ও নোটে দেওয়া কলেজের নাম দেখা যায়। অনুরোধ ও পরামর্শের লেখা সবাই দেখতে পায়, তাই সেখানে ব্যক্তিগত তথ্য লিখবেন না। ভুল রিপোর্ট ও স্ক্রিনশট প্রকাশ করা হয় না; এগুলো শুধু অ্যাডমিন দেখতে পান।</p>
      <h2>নিরাপত্তা</h2>
      <p>বারবার চেষ্টা সীমিত করতে আইপি ঠিকানার একটি গোপন হ্যাশ অল্প সময়ের জন্য রাখা হয়। ফর্ম ও প্রথম ভোটে স্প্যাম ঠেকাতে Cloudflare Turnstile ব্যবহার হয়; এটি আপনার ব্রাউজার থেকে Cloudflare-কে একটি যাচাই পাঠায়। সাইটটি Vercel-এ চলে, তথ্য থাকে Neon ডেটাবেসে এবং PDF ও স্ক্রিনশট থাকে Tigris-এর ব্যক্তিগত স্টোরেজে।</p>
      <h2>তথ্য মুছতে চাইলে</h2>
      <p><Link to="/contact" className="text-pen underline">অ্যাডমিনের সঙ্গে যোগাযোগ করুন</Link>।</p>
    </Doc>
  );
}

export function ContactPage() {
  const email = useSite().config?.contactEmail;
  return (
    <Doc title="যোগাযোগ">
      {email ? (
        <p>ইমেইল: <a className="text-pen underline break-all" href={`mailto:${email}`}>{email}</a></p>
      ) : (
        <p>যোগাযোগের ইমেইল এখনো যোগ করা হয়নি।</p>
      )}
      <p>সাইট নিয়ে পরামর্শ থাকলে <Link to="/requests" className="text-pen underline">পরামর্শ বক্সে</Link> লিখতে পারেন। কপিরাইট সংক্রান্ত আপত্তির জন্য <Link to="/remove-content" className="text-pen underline">সরানোর অনুরোধের ফর্ম</Link> ব্যবহার করুন।</p>
    </Doc>
  );
}

export function RemoveContentPage() {
  const [form, setForm] = useState({ name: '', email: '', noteReference: '', reason: '', evidence: '' });
  const { needsToken, closed } = useCaptcha();
  const [token, setToken] = useState<string | null>(null);
  const [website, setWebsite] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setErrors({});
    if (needsToken && !token) return setError('নিরাপত্তা যাচাই শেষ হওয়া পর্যন্ত অপেক্ষা করুন।');
    setBusy(true);
    try {
      await api('/removal-requests', { method: 'POST', json: { ...form, captchaToken: token, website } });
      setDone(true);
    } catch (err) {
      setErrors((err as ApiError).fields);
      setError((err as ApiError).message);
      setResetKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Doc title="নোট সরানোর অনুরোধ">
      {done ? (
        <p>আপনার অনুরোধ জমা হয়েছে। অ্যাডমিন এটি পর্যালোচনা করবেন এবং প্রয়োজন হলে আপনার দেওয়া ইমেইলে যোগাযোগ করবেন।</p>
      ) : closed ? (
        <Notice tone="error">এই ফর্মটি এখনো চালু করা হয়নি। কিছুদিন পরে আবার চেষ্টা করুন, অথবা যোগাযোগ পৃষ্ঠার ইমেইলে লিখুন।</Notice>
      ) : (
        <form onSubmit={submit} className="relative mt-5 space-y-4" noValidate>
          <Input label="আপনার নাম" value={form.name} onChange={set('name')} error={errors.name} maxLength={150} />
          <Input label="ইমেইল" type="email" value={form.email} onChange={set('email')} error={errors.email} />
          <Input label="PDF-এর নাম বা লিংক" value={form.noteReference} onChange={set('noteReference')} error={errors.noteReference} maxLength={500} />
          <Textarea label="কেন সরাতে বলছেন" value={form.reason} onChange={set('reason')} error={errors.reason} maxLength={3000} />
          <Textarea label="প্রমাণ বা আপনার অধিকারের তথ্য" value={form.evidence} onChange={set('evidence')} error={errors.evidence} maxLength={3000} />
          <Honeypot value={website} onChange={setWebsite} />
          <Turnstile onToken={setToken} resetKey={resetKey} />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" loading={busy}>অনুরোধ পাঠান</Button>
        </form>
      )}
    </Doc>
  );
}
