import { Storage } from '@google-cloud/storage';
import { loadEnv } from '../src/config/env';
import { isHrGcsConfigured } from '../src/storage/config';
import { createGcsStorageApi } from '../src/storage/gcs-compat';

async function main(): Promise<void> {
  const env = loadEnv();
  console.log('gcs_configured', isHrGcsConfigured(env));
  const api = createGcsStorageApi(env);
  const missing = await api.from('company-logos').download('__missing__');
  console.log('missing_download_error', Boolean(missing.error));

  const storage = new Storage({ keyFilename: env.HR_GCS_KEY_FILE });
  const [files] = await storage.bucket(env.HR_GCS_BUCKET).getFiles({ prefix: 'company-logos/', maxResults: 1 });
  console.log('sample_found', files.length === 1);
  if (!files[0]) {
    throw new Error('No company logo object found.');
  }

  const path = files[0].name.slice('company-logos/'.length);
  const downloaded = await api.from('company-logos').download(path);
  console.log('download_ok', Boolean(downloaded.data) && !downloaded.error);
  console.log('download_bytes', downloaded.data ? (await downloaded.data.arrayBuffer()).byteLength : 0);

  const signed = await api.from('company-logos').createSignedUrl(path, 60);
  console.log('signed_ok', Boolean(signed.data?.signedUrl) && !signed.error);
  if (signed.data?.signedUrl) {
    const response = await fetch(signed.data.signedUrl);
    const body = await response.arrayBuffer();
    console.log('signed_fetch_status', response.status);
    console.log('signed_fetch_bytes', body.byteLength);
  }

  const uploadPath = `smoke/${Date.now()}.txt`;
  const upload = await api.from('company-logos').createSignedUploadUrl(uploadPath);
  console.log('signed_upload_ok', Boolean(upload.data?.signedUrl) && !upload.error);
  if (upload.data?.signedUrl) {
    const put = await fetch(upload.data.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hr-gcs-smoke',
    });
    console.log('signed_put_status', put.status);
    const roundTrip = await api.from('company-logos').download(uploadPath);
    const text = roundTrip.data ? await roundTrip.data.text() : '';
    console.log('signed_put_roundtrip', text === 'hr-gcs-smoke');
    await api.from('company-logos').remove([uploadPath]);
  }

  const [all] = await storage.bucket(env.HR_GCS_BUCKET).getFiles();
  console.log('gcs_object_count', all.length);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'smoke failed');
  process.exit(1);
});
