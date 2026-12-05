/**
 * File storage for uploaded media (photos, Lottie animations).
 *
 * - Default: the local folder MEDIA_DIR (./data/media). Fine for development and a single server with a disk.
 * - S3-compatible object storage when MEDIA_S3_BUCKET is set: Cloudflare R2 (recommended: no egress fees),
 *   AWS S3, Backblaze B2 and similar. Needed on hosts whose disk is replaced on every deploy (e.g. Railway).
 *
 * R2 settings: MEDIA_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com, MEDIA_S3_BUCKET, MEDIA_S3_ACCESS_KEY_ID,
 * MEDIA_S3_SECRET_ACCESS_KEY, MEDIA_S3_REGION=auto. Set MEDIA_CDN_URL to the bucket's public address
 * (e.g. https://media.vectorscale.in) so browsers load images straight from R2; without it the app serves them at /media.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AwsClient } from 'aws4fetch';

export function mediaDir() { return process.env.MEDIA_DIR ?? path.resolve(process.cwd(), 'data/media'); }

interface S3Config { endpoint: string; bucket: string; client: AwsClient }
let s3cache: { sig: string; cfg: S3Config } | null = null;

function s3(): S3Config | null {
  const bucket = process.env.MEDIA_S3_BUCKET;
  if (!bucket) return null;
  const endpoint = (process.env.MEDIA_S3_ENDPOINT ?? '').replace(/\/$/, '');
  const accessKeyId = process.env.MEDIA_S3_ACCESS_KEY_ID ?? '';
  const secretAccessKey = process.env.MEDIA_S3_SECRET_ACCESS_KEY ?? '';
  if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('MEDIA_S3_BUCKET is set, so MEDIA_S3_ENDPOINT, MEDIA_S3_ACCESS_KEY_ID and MEDIA_S3_SECRET_ACCESS_KEY are needed too');
  const sig = [bucket, endpoint, accessKeyId, secretAccessKey, process.env.MEDIA_S3_REGION].join('|');
  if (s3cache?.sig !== sig) {
    s3cache = { sig, cfg: { endpoint, bucket, client: new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: process.env.MEDIA_S3_REGION || 'auto' }) } };
  }
  return s3cache.cfg;
}

export function storageKind(): 'local' | 's3' { return process.env.MEDIA_S3_BUCKET ? 's3' : 'local'; }

const objectUrl = (c: S3Config, key: string) => `${c.endpoint}/${c.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;

/** Store a file under `key` (e.g. "<business-id>/<asset-id>-960.webp"). */
export async function putObject(key: string, data: Buffer, contentType: string): Promise<void> {
  const c = s3();
  if (!c) {
    const file = path.join(mediaDir(), key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
    return;
  }
  const r = await c.client.fetch(objectUrl(c, key), {
    method: 'PUT', body: new Uint8Array(data),
    headers: { 'content-type': contentType, 'cache-control': 'public, max-age=31536000, immutable' },
  });
  if (!r.ok) throw new Error(`Media upload failed (${r.status}): ${(await r.text()).slice(0, 200)}`);
}

/** Read a stored file, or null if it does not exist. */
export async function getObject(key: string): Promise<Buffer | null> {
  const c = s3();
  if (!c) return readFile(path.join(mediaDir(), key)).catch(() => null);
  const r = await c.client.fetch(objectUrl(c, key));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Media read failed (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}
