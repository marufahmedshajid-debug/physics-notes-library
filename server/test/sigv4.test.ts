import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presignUrl } from '../src/storage/sigv4.js';

// The worked example from the AWS documentation ("Authenticating Requests: Using Query Parameters (AWS Signature Version 4)").
test('SigV4 presigned URL matches the AWS documentation example', () => {
  const url = presignUrl({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1', expiresSeconds: 86400, date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(
    url,
    'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
  );
});

test('signed extra headers and query parameters change the signature', () => {
  const base = { method: 'PUT' as const, host: 'b.t3.storage.dev', path: '/notes/a.pdf', accessKeyId: 'A', secretAccessKey: 'S', region: 'auto', expiresSeconds: 300, date: new Date('2026-01-01T00:00:00Z') };
  const sig = (u: string) => new URL(u).searchParams.get('X-Amz-Signature');
  const plain = presignUrl(base);
  const withType = presignUrl({ ...base, signedHeaders: { 'content-type': 'application/pdf' } });
  assert.notEqual(sig(plain), sig(withType));
  assert.match(withType, /X-Amz-SignedHeaders=content-type%3Bhost/);
  assert.notEqual(sig(plain), sig(presignUrl({ ...base, query: { 'response-content-type': 'application/pdf' } })));
});
