import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../../config/env';
import { isHrAuthConfigured } from '../../config/env';
import { query, queryOne } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { isValidEmail, normalizeEmail } from '../../shared/email';
import { AppError } from '../../shared/errors/app-error';
import { portalPublicUrl } from '../../shared/portal-public-url';
import { hitRateLimit, type RateWindow } from '../../shared/rate-limit';
import { sendPortalMail } from '../notifications/mail';
import { PASSWORD_RESET_TTL_MS, createRawToken, hashToken } from './hr-tokens';

/** Up to 5 reset emails per address every 3 hours. */
export const PASSWORD_RESET_EMAIL_WINDOW_MS = 3 * 60 * 60 * 1000;
export const PASSWORD_RESET_EMAIL_MAX = 5;

/** Broader guard per client IP every hour. */
export const PASSWORD_RESET_IP_WINDOW_MS = 60 * 60 * 1000;
export const PASSWORD_RESET_IP_MAX = 15;

const PASSWORD_RESET_LIMIT_MESSAGE =
  'You can request up to 5 password reset emails every 3 hours. Please wait before trying again.';

const emailHits = new Map<string, RateWindow>();
const ipHits = new Map<string, RateWindow>();

type ResetEmployee = {
  id: string;
  full_name: string | null;
  email: string | null;
  user_id: string | null;
  deleted_at: string | null;
};

/** Server-configured reset page — never trust client redirect URLs in email links. */
export function resolvePasswordResetRedirect(): string {
  return portalPublicUrl('/reset-password');
}

/** Direct link to the ERP Portal reset page — avoids Supabase /auth/v1/verify redirect issues. */
export function buildPasswordResetLink(redirectTo: string, hashedToken: string): string {
  const url = new URL(redirectTo);
  url.searchParams.set('token_hash', hashedToken);
  url.searchParams.set('type', 'recovery');
  return url.toString();
}

export function buildCloudPasswordResetLink(redirectTo: string, token: string): string {
  const url = new URL(redirectTo);
  url.searchParams.set('token', token);
  return url.toString();
}

async function sendResetMail(email: string, fullName: string, resetLink: string): Promise<void> {
  await sendPortalMail({
    to: [email],
    subject: 'Reset your ERP Portal password',
    eyebrow: 'Account',
    title: 'Reset your password',
    greeting: `Hi ${fullName},`,
    paragraphs: [
      'We received a request to reset your ERP Portal password. Open the address below to choose a new one.',
      'If you did not ask for this, you can ignore this email. Your password will stay the same.',
    ],
    cta: { label: 'Reset password', href: resetLink },
  });
}

export function createPasswordResetService(supabase: SupabaseClient, env?: Env) {
  async function requestCloudReset(email: string): Promise<{ sent: true }> {
    if (!env) {
      throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Password reset is not configured.', 503);
    }

    const employee = await queryOne<ResetEmployee>(
      env,
      `select id, full_name, email, user_id, deleted_at
       from public.employees
       where lower(email) = $1
       limit 1`,
      [email],
    );

    if (!employee?.user_id || employee.deleted_at) {
      return { sent: true as const };
    }

    const rawToken = createRawToken();
    await query(
      env,
      `update auth.password_reset_tokens
       set used_at = now()
       where user_id = $1 and used_at is null`,
      [employee.user_id],
    );
    await query(
      env,
      `insert into auth.password_reset_tokens (user_id, token_hash, expires_at)
       values ($1, $2, now() + make_interval(secs => $3))`,
      [employee.user_id, hashToken(rawToken), Math.floor(PASSWORD_RESET_TTL_MS / 1000)],
    );

    const resetLink = buildCloudPasswordResetLink(resolvePasswordResetRedirect(), rawToken);
    await sendResetMail(email, employee.full_name || 'there', resetLink);
    return { sent: true as const };
  }

  async function requestSupabaseReset(email: string): Promise<{ sent: true }> {
    const { data: employee, error: employeeError } = await supabase
      .from('employees')
      .select('id, full_name, email, user_id, deleted_at')
      .eq('email', email)
      .maybeSingle();
    if (employeeError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Could not process this reset request.', 500);
    }

    if (!employee?.user_id || employee.deleted_at) {
      return { sent: true as const };
    }

    const redirectTo = resolvePasswordResetRedirect();
    const { data: linkData, error: linkError } = await supabase.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo },
    });
    if (linkError || !linkData?.properties?.hashed_token) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Could not create a reset link.', 500);
    }

    const resetLink = buildPasswordResetLink(redirectTo, linkData.properties.hashed_token);
    const fullName = (employee.full_name as string) || 'there';
    await sendResetMail(email, fullName, resetLink);
    return { sent: true as const };
  }

  return {
    async requestReset(input: { email: string; ipAddress?: string | null }) {
      const email = normalizeEmail(input.email);
      if (!isValidEmail(email)) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Enter a valid email address.', 400);
      }

      const ipKey = input.ipAddress?.trim() || 'unknown';
      hitRateLimit(
        ipHits,
        ipKey,
        Date.now(),
        PASSWORD_RESET_IP_WINDOW_MS,
        PASSWORD_RESET_IP_MAX,
        PASSWORD_RESET_LIMIT_MESSAGE,
      );
      hitRateLimit(
        emailHits,
        email,
        Date.now(),
        PASSWORD_RESET_EMAIL_WINDOW_MS,
        PASSWORD_RESET_EMAIL_MAX,
        PASSWORD_RESET_LIMIT_MESSAGE,
      );

      if (env && isHrAuthConfigured(env)) {
        return requestCloudReset(email);
      }
      return requestSupabaseReset(email);
    },
  };
}

/** @internal test helper */
export function resetPasswordResetRateLimits(): void {
  emailHits.clear();
  ipHits.clear();
}
