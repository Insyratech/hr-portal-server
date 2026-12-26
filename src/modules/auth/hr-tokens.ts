import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
export type AccessTokenPayload = {
  sub: string;
  email: string;
};

export const HR_TOKEN_ISSUER = 'hr-portal';
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function secretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export function createRawToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function signHrAccessToken(
  payload: AccessTokenPayload,
  secret: string,
): Promise<string> {
  return new SignJWT({ email: payload.email, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuer(HR_TOKEN_ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secretKey(secret));
}

export async function verifyHrAccessToken(token: string, secret: string): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, secretKey(secret), {
      issuer: HR_TOKEN_ISSUER,
    });
    const sub = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email : '';
    if (!sub || payload.typ !== 'access') {
      throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Invalid access token.', 401);
    }
    return { sub, email };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Invalid or expired access token.', 401);
  }
}
