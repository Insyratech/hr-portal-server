import { readFileSync } from 'node:fs';
import { Storage } from '@google-cloud/storage';

type ListedObject = {
  name?: string;
  id?: string | null;
  metadata?: { size?: number | string | null; mimetype?: string | null } | null;
};

function loadEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    out[trimmed.slice(0, index)] = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

async function supabaseJson<T>(url: string, key: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${url}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(`Supabase storage request failed: ${response.status} ${path}`);
  }
  return (await response.json()) as T;
}

async function listPrefix(
  url: string,
  key: string,
  bucket: string,
  prefix: string,
): Promise<Array<{ path: string; contentType: string }>> {
  const files: Array<{ path: string; contentType: string }> = [];
  let offset = 0;
  for (;;) {
    const items = await supabaseJson<ListedObject[]>(url, key, `/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      body: JSON.stringify({ prefix, limit: 1000, offset }),
    });
    for (const item of items) {
      const name = item.name ?? '';
      if (!name) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      if (item.id) {
        files.push({
          path,
          contentType: item.metadata?.mimetype || 'application/octet-stream',
        });
      } else {
        files.push(...(await listPrefix(url, key, bucket, path)));
      }
    }
    if (items.length < 1000) break;
    offset += 1000;
  }
  return files;
}

async function downloadObject(url: string, key: string, bucket: string, path: string): Promise<Buffer> {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${encoded}`, {
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
    },
  });
  if (!response.ok) {
    throw new Error(`Download failed for ${bucket}/${path}: ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function main(): Promise<void> {
  const env = loadEnv('.env');
  const supabaseUrl = (env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const bucketName = (process.env.HR_GCS_BUCKET ?? env.HR_GCS_BUCKET ?? 'mg-hr-documents').trim();
  const keyFilename =
    process.env.HR_GCS_KEY_FILE ?? `${process.env.HOME}/.config/thirty-mg-db/hr-render.json`;

  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const storage = new Storage({ keyFilename });
  const gcsBucket = storage.bucket(bucketName);
  const buckets = await supabaseJson<Array<{ name?: string; id?: string }>>(
    supabaseUrl,
    serviceKey,
    '/storage/v1/bucket',
  );

  let copied = 0;
  let skipped = 0;
  for (const bucket of buckets) {
    const name = bucket.name || bucket.id;
    if (!name) continue;
    const files = await listPrefix(supabaseUrl, serviceKey, name, '');
    for (const file of files) {
      const objectKey = `${name}/${file.path}`;
      const destination = gcsBucket.file(objectKey);
      const [exists] = await destination.exists();
      if (exists) {
        skipped += 1;
        continue;
      }
      const body = await downloadObject(supabaseUrl, serviceKey, name, file.path);
      await destination.save(body, {
        resumable: false,
        contentType: file.contentType,
        metadata: { cacheControl: 'private, max-age=0' },
      });
      copied += 1;
    }
    console.log(`bucket ${name} files=${files.length}`);
  }

  const [gcsFiles] = await gcsBucket.getFiles();
  console.log(`copied=${copied}`);
  console.log(`skipped_existing=${skipped}`);
  console.log(`gcs_objects=${gcsFiles.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Copy failed.');
  process.exit(1);
});
