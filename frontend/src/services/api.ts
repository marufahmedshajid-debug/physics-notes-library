export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

const NETWORK_MESSAGE = 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। সংযোগ দেখে আবার চেষ্টা করুন।';
const SERVER_MESSAGE = 'সার্ভার থেকে উত্তর পাওয়া যায়নি। একটু পরে আবার চেষ্টা করুন।';

/** Calls this site's own API (`/api/...`). Cookies are same-origin only; no secret ever lives in this code. */
export async function api<T = unknown>(
  path: string,
  options: { method?: string; json?: unknown; body?: BodyInit; signal?: AbortSignal } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      signal: options.signal,
      headers: options.json !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new ApiError(0, 'network', NETWORK_MESSAGE);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    throw new ApiError(res.status, data?.error?.code ?? 'http', data?.error?.message ?? SERVER_MESSAGE, data?.error?.fields ?? {});
  }
  return data as T;
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * PUTs a file with progress. XHR is used because fetch cannot report upload progress.
 * `target` is either a signed storage URL (with the exact headers the API returned) or this site's own relay path.
 */
export function putFile(target: string, headers: Record<string, string>, file: Blob, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', target);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let data: { error?: { code?: string; message?: string } } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* the storage service answers with XML, not JSON */
      }
      reject(new ApiError(xhr.status, data?.error?.code ?? 'upload_http', data?.error?.message ?? 'আপলোড করা যায়নি। আবার চেষ্টা করুন।'));
    };
    // A CORS failure and a dropped connection look the same to the browser.
    xhr.onerror = () => reject(new ApiError(0, 'upload_network', 'আপলোডের সময় সংযোগ কেটে গেছে।'));
    xhr.send(file);
  });
}
