import { loadEnv } from '../src/config/env';
import { getPool } from '../src/db/pool';
import { signHrAccessToken } from '../src/modules/auth/hr-tokens';
import { isHrGcsConfigured } from '../src/storage/config';
import { createGcsStorageApi } from '../src/storage/gcs-compat';

type Json = { success?: boolean; data?: unknown; error?: { message?: string } };

function hostOf(url: string | null | undefined): string {
  if (!url) return 'none';
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
}

async function api(path: string, token: string): Promise<{ status: number; body: Json }> {
  const response = await fetch(`http://127.0.0.1:3001${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status, body: (await response.json()) as Json };
}

async function main(): Promise<void> {
  const env = loadEnv();
  console.log('gcs_configured', isHrGcsConfigured(env));

  const pool = await getPool(env);
  const users = await pool.query<{ user_id: string; email: string }>(
    `select user_id, email
     from employees
     where status = 'active'
       and deleted_at is null
       and user_id is not null
     order by created_at asc`,
  );

  const tokens: string[] = [];
  for (const row of users.rows) {
    const candidate = await signHrAccessToken({ sub: row.user_id, email: row.email }, env.HR_JWT_SECRET);
    const me = await api('/api/v1/me', candidate);
    if (me.status === 200) tokens.push(candidate);
  }
  console.log('auth_sessions', tokens.length);
  if (tokens.length === 0) throw new Error('Could not resolve a local employee session.');

  let companiesStatus = 0;
  let companyRows: unknown[] = [];
  for (const token of tokens) {
    const companies = await api('/api/v1/companies', token);
    if (companies.status === 200) {
      companiesStatus = companies.status;
      companyRows = Array.isArray(companies.body.data) ? companies.body.data : [];
      break;
    }
  }
  console.log('companies_status', companiesStatus);
  const logoHosts = companyRows
    .map((row) => hostOf((row as { logoUrl?: string | null }).logoUrl))
    .filter((host) => host !== 'none');
  console.log('company_count', companyRows.length);
  console.log('logo_url_count', logoHosts.length);
  console.log('logo_hosts', [...new Set(logoHosts)].join(',') || 'none');

  let logoFetchStatus = 0;
  let logoFetchBytes = 0;
  const firstLogo = companyRows
    .map((row) => (row as { logoUrl?: string | null }).logoUrl)
    .find((url): url is string => Boolean(url));
  if (firstLogo) {
    const logoResponse = await fetch(firstLogo);
    logoFetchStatus = logoResponse.status;
    logoFetchBytes = (await logoResponse.arrayBuffer()).byteLength;
  }
  console.log('logo_fetch_status', logoFetchStatus);
  console.log('logo_fetch_bytes', logoFetchBytes);

  let sopStatus = 0;
  let sopRows: unknown[] = [];
  let sopToken = '';
  for (const token of tokens) {
    const files = await api('/api/v1/inventory/sops/files', token);
    sopStatus = files.status;
    if (files.status === 200) {
      sopRows = Array.isArray(files.body.data) ? files.body.data : [];
      sopToken = token;
      break;
    }
  }
  console.log('sop_list_status', sopStatus);
  console.log('sop_file_count', sopRows.length);
  const firstSopId = sopRows[0] && typeof sopRows[0] === 'object' ? (sopRows[0] as { id?: string }).id : '';
  if (firstSopId && sopToken) {
    const pdf = await api(`/api/v1/inventory/sops/files/${firstSopId}/pdf`, sopToken);
    const content = (pdf.body.data as { contentBase64?: string } | undefined)?.contentBase64 ?? '';
    const bytes = content ? Buffer.from(content, 'base64') : Buffer.alloc(0);
    console.log('sop_pdf_status', pdf.status);
    console.log('sop_pdf_bytes', bytes.length);
    console.log('sop_pdf_magic', bytes.subarray(0, 4).toString() === '%PDF');
  } else {
    console.log('sop_pdf_status', 0);
  }

  const weekly = await pool.query<{ id: string }>(
    `select id from weekly_work_updates where storage_path is not null order by created_at desc limit 1`,
  );
  let weeklyStatus = 0;
  let weeklyHost = 'none';
  let weeklyBytes = 0;
  if (weekly.rows[0]) {
    for (const token of tokens) {
      const download = await api(`/api/v1/work/weekly-updates/${weekly.rows[0].id}/download`, token);
      weeklyStatus = download.status;
      if (download.status === 200) {
        const url = (download.body.data as { url?: string } | undefined)?.url;
        weeklyHost = hostOf(url);
        if (url) {
          const file = await fetch(url);
          weeklyBytes = (await file.arrayBuffer()).byteLength;
        }
        break;
      }
    }
  }
  console.log('weekly_download_status', weeklyStatus);
  console.log('weekly_download_host', weeklyHost);
  console.log('weekly_download_bytes', weeklyBytes);

  const attachment = await pool.query<{ grievance_id: string; id: string }>(
    `select grievance_id, id from grievance_attachments order by created_at desc limit 1`,
  );
  let grievanceStatus = 0;
  let grievanceHost = 'none';
  let grievanceBytes = 0;
  if (attachment.rows[0]) {
    for (const token of tokens) {
      const download = await api(
        `/api/v1/grievances/${attachment.rows[0].grievance_id}/attachments/${attachment.rows[0].id}/url`,
        token,
      );
      grievanceStatus = download.status;
      if (download.status === 200) {
        const url = (download.body.data as { url?: string } | undefined)?.url;
        grievanceHost = hostOf(url);
        if (url) {
          const file = await fetch(url);
          grievanceBytes = (await file.arrayBuffer()).byteLength;
        }
        break;
      }
    }
  }
  console.log('grievance_download_status', grievanceStatus);
  console.log('grievance_download_host', grievanceHost);
  console.log('grievance_download_bytes', grievanceBytes);

  const storage = createGcsStorageApi(env);
  const signed = await storage.from('company-logos').createSignedUploadUrl(`smoke/cors-${Date.now()}.txt`);
  if (!signed.data?.signedUrl) throw new Error('Could not create CORS probe URL.');
  const preflight = await fetch(signed.data.signedUrl, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  console.log('cors_preflight_status', preflight.status);
  console.log('cors_allow_origin', preflight.headers.get('access-control-allow-origin') ?? '');
  console.log('cors_allow_methods', preflight.headers.get('access-control-allow-methods') ?? '');
  await storage.from('company-logos').remove([signed.data.path]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'verify failed');
  process.exit(1);
});
