import jwt from 'jsonwebtoken';
import { NETWORK_PASSPHRASE } from '@/constants';
import { AuthenticationError } from './errors';
import { getSEP10Configuration, isValidWalletAddress } from './sep10';

/**
 * Returns the wallet proven by the `Authorization: Bearer` session token that
 * `/api/auth/verify` issued. Throws `AuthenticationError` when it is absent, invalid, expired,
 * or was issued for another network.
 */
export function requireWalletSession(request: Request): string {
  const config = getSEP10Configuration();
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) {
    throw new AuthenticationError('authorization_denied', 'A wallet session is required');
  }

  let claims: string | jwt.JwtPayload;
  try {
    claims = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer: config.homeDomain,
      audience: config.webAuthDomain,
    });
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AuthenticationError('session_expired', 'The wallet session has expired');
    }
    throw new AuthenticationError('authorization_denied', 'The wallet session is invalid');
  }

  if (
    typeof claims === 'string' ||
    claims.network !== NETWORK_PASSPHRASE ||
    !isValidWalletAddress(claims.account)
  ) {
    throw new AuthenticationError('authorization_denied', 'The wallet session is invalid');
  }
  return claims.account;
}
