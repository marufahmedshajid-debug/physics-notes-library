/**
 * The admin's upload / replace flow, as the browser runs it:
 *   1. send the details plus the file's size and SHA-256 -> the API stages the upload and returns a signed PUT URL
 *   2. PUT the file straight to private storage (progress shown)
 *   3. ask the API to verify it (size, %PDF header, trailer, checksum) and swap it in
 * A replacement never touches the live file until step 3 succeeds.
 */
import { api, ApiError, putFile, sha256Hex } from './api';

interface Staged {
  id: string;
  upload: { url: string; headers: Record<string, string> };
  proxyPath: string;
  /** Largest file the API can relay if the browser cannot reach storage directly (Vercel's request-body limit). */
  relayMaxBytes: number;
}

export interface UploadRequest {
  /** `/admin/uploads` for a new note, `/admin/notes/:id/replace` for a replacement. */
  endpoint: string;
  details?: Record<string, unknown>;
  file: File;
  allowDuplicate?: boolean;
  onProgress: (percent: number) => void;
}

export async function uploadPdf(req: UploadRequest): Promise<{ id: string; status: string }> {
  const { file } = req;
  const sha256 = await sha256Hex(file);
  const staged = await api<Staged>(req.endpoint, {
    method: 'POST',
    json: { ...req.details, fileName: file.name, fileSize: file.size, sha256, allowDuplicate: req.allowDuplicate },
  });
  try {
    try {
      await putFile(staged.upload.url, staged.upload.headers, file, req.onProgress);
    } catch (err) {
      // status 0 = the browser could not reach storage (CORS not set up, or offline). Files up to the relay limit can go through the API instead.
      if (!(err instanceof ApiError) || err.status !== 0 || file.size > staged.relayMaxBytes) {
        throw err instanceof ApiError && err.status === 0
          ? new ApiError(0, 'storage_unreachable', 'ফাইলটি স্টোরেজে পাঠানো যায়নি। ইন্টারনেট দেখুন এবং বাকেটের CORS সেটিং ঠিক আছে কি না যাচাই করুন (docs/TIGRIS-SETUP.md)।')
          : err;
      }
      await putFile(staged.proxyPath, { 'content-type': 'application/pdf' }, file, req.onProgress);
    }
    return await api<{ id: string; status: string }>(`/admin/uploads/${staged.id}/complete`, { method: 'POST', json: {} });
  } catch (err) {
    // Leave nothing half-finished behind. A live, approved PDF is never touched by this.
    await api(`/admin/uploads/${staged.id}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}
