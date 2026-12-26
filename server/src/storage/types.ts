export interface HeadResult {
  size: number;
  etag: string | null;
}

/** Private object storage. Implemented by TigrisStorage (S3-compatible API). */
export interface Storage {
  /** URL the admin's browser PUTs the PDF to. The headers listed MUST be sent exactly as given. */
  presignPut(key: string, ttlSeconds: number): Promise<{ url: string; headers: Record<string, string>; expiresAt: number }>;
  head(key: string): Promise<HeadResult | null>;
  /** Reads `length` bytes starting at `start`. */
  readRange(key: string, start: number, length: number): Promise<Uint8Array>;
  /** Streams the whole object through SHA-256 (server-side verification of an upload). */
  sha256(key: string): Promise<{ sha256: string; size: number }>;
  put(key: string, body: Uint8Array, contentType: string): Promise<{ etag: string | null }>;
  /** Reads an object with the server's own credentials (optionally a byte range). The caller has already authorised the request. */
  get(key: string, range?: string | null): Promise<Response>;
  delete(key: string): Promise<void>;
}
