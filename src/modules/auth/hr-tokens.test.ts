import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { hashToken, signHrAccessToken, verifyHrAccessToken } from './hr-tokens';
import { buildCloudPasswordResetLink } from './password-reset';

describe('HR access tokens', () => {
  const secret = 'hr-test-jwt-secret-value-32chars';

  it('signs and verifies an HR access token', async () => {
    const token = await signHrAccessToken({ sub: 'user-1', email: 'person@example.com' }, secret);
    await expect(verifyHrAccessToken(token, secret)).resolves.toEqual({
      sub: 'user-1',
      email: 'person@example.com',
    });
  });

  it('rejects a token signed with another secret', async () => {
    const token = await signHrAccessToken({ sub: 'user-1', email: 'person@example.com' }, secret);
    await expect(verifyHrAccessToken(token, 'another-hr-jwt-secret-value-32ch')).rejects.toMatchObject({
      code: API_ERROR_CODES.UNAUTHORIZED,
      statusCode: 401,
    });
  });

  it('hashes reset and refresh tokens without storing the raw value', () => {
    expect(hashToken('raw-token')).toHaveLength(64);
    expect(hashToken('raw-token')).not.toBe('raw-token');
  });
});

describe('buildCloudPasswordResetLink', () => {
  it('builds a portal URL with the Cloud SQL reset token', () => {
    const link = buildCloudPasswordResetLink(
      'https://hr-portal-client-nine.vercel.app/reset-password',
      'cloud-reset-token',
    );
    const url = new URL(link);
    expect(url.pathname).toBe('/reset-password');
    expect(url.searchParams.get('token')).toBe('cloud-reset-token');
    expect(url.searchParams.get('token_hash')).toBeNull();
  });
});
