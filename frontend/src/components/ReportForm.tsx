import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { useSite } from '../hooks/useSite';
import { Button, Notice, Textarea, useToast } from './ui';
import { Honeypot, Turnstile, useCaptcha } from './Turnstile';

/** Shrinks a screenshot before it leaves the phone: at most 1600 px on the long side, JPEG, under the server's limit. */
async function shrink(file: File, maxBytes: number): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('ছবিটি পড়া যায়নি। PNG, JPEG বা WebP ছবি দিন।');
  }
  for (const [side, quality] of [[1600, 0.82], [1600, 0.65], [1200, 0.6], [900, 0.55]] as const) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= maxBytes) {
      bitmap.close();
      return blob;
    }
  }
  bitmap.close();
  throw new Error('ছবিটি অনেক বড়। একটি ছোট স্ক্রিনশট দিন।');
}

/** Report a Mistake: anyone can send it. Text and/or one screenshot; no name, e-mail or account. */
export function ReportForm({ noteId, onDone }: { noteId: string; onDone: () => void }) {
  const toast = useToast();
  const { config } = useSite();
  const { needsToken, closed } = useCaptcha();
  const [description, setDescription] = useState('');
  const [shot, setShot] = useState<{ blob: Blob; preview: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [website, setWebsite] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const maxBytes = (config?.reportImageMaxKb ?? 2048) * 1024;

  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.preview); }, [shot]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError('');
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setError('শুধু PNG, JPEG বা WebP ছবি দেওয়া যাবে।');
    try {
      const blob = await shrink(file, maxBytes);
      setShot({ blob, preview: URL.createObjectURL(blob) });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const text = description.trim();
    if (!text && !shot) return setError('ভুলটি লিখুন অথবা একটি স্ক্রিনশট যোগ করুন।');
    if (text && text.length < 10) return setError('ভুলটি কমপক্ষে ১০ অক্ষরে বর্ণনা করুন, যেমন কোন পৃষ্ঠায় কী ভুল।');
    if (needsToken && !token) return setError('নিরাপত্তা যাচাই শেষ হওয়া পর্যন্ত অপেক্ষা করুন।');
    setBusy(true);
    try {
      const made = await api<{ id: string; upload?: { path: string; token: string } }>(`/notes/${noteId}/reports`, {
        method: 'POST',
        json: { description: text || null, imageType: shot ? 'image/jpeg' : null, captchaToken: token, website },
      });
      if (shot && made.upload) {
        const res = await fetch(made.upload.path, {
          method: 'PUT', credentials: 'same-origin', body: shot.blob,
          headers: { 'content-type': 'image/jpeg', 'x-upload-token': made.upload.token },
        }).catch(() => null);
        if (!res?.ok) {
          toast(text ? 'লেখা রিপোর্ট পাঠানো হয়েছে, কিন্তু স্ক্রিনশটটি যায়নি।' : 'স্ক্রিনশট পাঠানো যায়নি। আবার চেষ্টা করুন।', 'error');
          if (!text) throw new ApiError(res?.status ?? 0, 'image', 'স্ক্রিনশট পাঠানো যায়নি। আবার চেষ্টা করুন।');
          return onDone();
        }
      }
      toast('রিপোর্ট পাঠানো হয়েছে। ধন্যবাদ!');
      onDone();
    } catch (err) {
      setError((err as ApiError).fields?.description ?? (err as ApiError).message);
      setResetKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  }

  if (closed) return <Notice tone="error">রিপোর্ট পাঠানোর ফর্মটি এখনো চালু করা হয়নি। কিছুদিন পরে আবার চেষ্টা করুন।</Notice>;

  return (
    <form onSubmit={submit} className="relative space-y-4" noValidate>
      <Textarea
        label="কী ভুল আছে" optional value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={4}
        hint="কোন পৃষ্ঠায়, কোন লাইনে ভুল এবং সঠিক উত্তর কী হওয়া উচিত তা লিখুন। স্ক্রিনশট দিলে লেখা ছাড়াও পাঠাতে পারেন।"
      />
      <div>
        <span className="mb-1 block text-sm font-medium">স্ক্রিনশট <span className="font-normal text-muted">(ঐচ্ছিক)</span></span>
        {shot ? (
          <div className="flex items-start gap-3">
            <img src={shot.preview} alt="স্ক্রিনশটের প্রিভিউ" className="max-h-40 rounded-lg border border-rule" />
            <Button type="button" small variant="secondary" onClick={() => setShot(null)}><X className="size-4" aria-hidden />সরান</Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => fileInput.current?.click()}><ImagePlus className="size-4" aria-hidden />ছবি যোগ করুন</Button>
        )}
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} data-testid="report-image"
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <p className="mt-1 text-xs text-muted">ছবিতে নিজের নাম বা ব্যক্তিগত তথ্য থাকলে কেটে দিন। ছবি শুধু অ্যাডমিন দেখতে পান।</p>
      </div>
      <Honeypot value={website} onChange={setWebsite} />
      <Turnstile onToken={setToken} resetKey={resetKey} />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" loading={busy}>রিপোর্ট পাঠান</Button>
    </form>
  );
}
