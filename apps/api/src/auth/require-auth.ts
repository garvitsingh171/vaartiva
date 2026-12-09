import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler } from 'express';
import type { AuthInstance } from './auth.js';
import type { PrismaClient } from '../database/client.js';

export interface AuthPrincipal {
  kind: 'registered';
  userId: string;
  sessionId: string;
}

export function requireAuth(auth: AuthInstance, database: PrismaClient): RequestHandler {
  return async (request, response, next) => {
    try {
      const result = await auth.api.getSession({
        headers: fromNodeHeaders(request.headers),
        returnHeaders: true,
      });
      // Better Auth refreshes the database expiry and session cookie together.
      // Forward every cookie so activity on business routes extends the browser session too.
      for (const cookie of result.headers.getSetCookie()) response.append('Set-Cookie', cookie);
      const session = result.response;
      if (!session) {
        response
          .status(401)
          .json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
        return;
      }
      const active = await database.user.findUnique({
        where: { id: session.user.id },
        select: { lifecycleState: true },
      });
      if (active?.lifecycleState !== 'ACTIVE') {
        response.status(401).json({
          error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' },
        });
        return;
      }
      if (!session.user.emailVerified) {
        response.status(403).json({
          error: { code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email before continuing.' },
        });
        return;
      }
      request.principal = {
        kind: 'registered',
        userId: session.user.id,
        sessionId: session.session.id,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireSameOrigin(publicOrigin: string): RequestHandler {
  return (request, response, next) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      next();
      return;
    }
    const bearer = /^Bearer [A-Za-z0-9._~-]+$/.test(request.get('authorization') ?? '');
    const nativeBearer =
      bearer &&
      !request.get('cookie') &&
      !request.get('sec-fetch-site') &&
      request.get('origin') === 'vaartiva://';
    if (
      !nativeBearer &&
      (request.get('origin') !== publicOrigin || request.get('sec-fetch-site') === 'cross-site')
    ) {
      response
        .status(403)
        .json({ error: { code: 'FORBIDDEN', message: 'Request origin is not allowed.' } });
      return;
    }
    next();
  };
}
