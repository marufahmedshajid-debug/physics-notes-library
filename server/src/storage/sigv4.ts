/**
 * AWS Signature Version 4, query-string ("presigned URL") form, for the S3 API.
 *
 * This is NOT a custom algorithm: it is the published AWS SigV4 procedure that every S3-compatible service,
 * including Tigris, accepts. It is implemented here, with node:crypto HMAC-SHA256 only, because the AWS SDK
 * cannot be installed in the environment this project was written in. The implementation is checked against
 * the worked example in the AWS documentation (see test/sigv4.test.ts). The Storage interface lets you swap
 * in @aws-sdk/s3-request-presigner instead; nothing else in the app changes.
 */
import { createHash, createHmac } from 'node:crypto';

const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data, 'utf8').digest();
const hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** RFC 3986 encoding as required by SigV4. */
export const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encodePath = (p: string) => p.split('/').map(rfc3986).join('/');

export interface PresignInput {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  /** Host (and port if not default), exactly as it will appear in the request. */
  host: string;
  /** Absolute path starting with "/" (not yet encoded). */
  path: string;
  /** Extra query parameters to sign. */
  query?: Record<string, string>;
  /** Extra headers that must be sent by the caller and are covered by the signature (host is always signed). */
  signedHeaders?: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  expiresSeconds: number;
  /** Signing time. */
  date: Date;
  protocol?: 'https' | 'http';
}

export function presignUrl(i: PresignInput): string {
  const service = i.service ?? 's3';
  const amzDate = i.date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${i.region}/${service}/aws4_request`;

  const headers: Record<string, string> = { host: i.host };
  for (const [k, v] of Object.entries(i.signedHeaders ?? {})) headers[k.toLowerCase()] = v.trim().replace(/\s+/g, ' ');
  const headerNames = Object.keys(headers).sort();
  const signedHeaders = headerNames.join(';');

  const query: Record<string, string> = {
    ...(i.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${i.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(i.expiresSeconds),
    'X-Amz-SignedHeaders': signedHeaders,
  };
  const canonicalQuery = Object.entries(query)
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalPath = encodePath(i.path);
  const canonicalRequest = [
    i.method,
    canonicalPath,
    canonicalQuery,
    headerNames.map((n) => `${n}:${headers[n]}\n`).join(''),
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonicalRequest)].join('\n');
  const kDate = hmac('AWS4' + i.secretAccessKey, day);
  const kRegion = hmac(kDate, i.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return `${i.protocol ?? 'https'}://${i.host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
