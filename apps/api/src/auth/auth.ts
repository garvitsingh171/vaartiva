import { betterAuth } from 'better-auth';
import { randomUUID } from 'node:crypto';
import { APIError, createAuthEndpoint, createAuthMiddleware } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { bearer } from 'better-auth/plugins';
import type { PrismaClient } from '../database/client.js';
import { getAuthDatabaseClient } from '../database/client.js';
import { parseAuthConfig } from '../config/auth.js';
import type { AuthConfig } from '../config/auth.js';
import { parseEnvironment } from '../config/env.js';
import { createAuthEmailSender } from './email.js';
import { currentRequestId } from '../middleware/request-context.js';

const permittedSignupFields = new Set(['name', 'email', 'password', 'callbackURL']);

function normalizeSignup(body: unknown): {
  name: string;
  email: string;
  password: string;
  callbackURL?: string;
} {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new APIError('BAD_REQUEST', { message: 'Invalid registration information.' });
  }
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => !permittedSignupFields.has(key))) {
    throw new APIError('BAD_REQUEST', { message: 'Unsupported registration field.' });
  }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!name || Array.from(name).length > 100 || /[\p{Cc}]/u.test(name)) {
    throw new APIError('BAD_REQUEST', {
      message: 'Display name must be 1 to 100 characters without control characters.',
    });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new APIError('BAD_REQUEST', { message: 'Enter a valid email address.' });
  }
  if (typeof input.password !== 'string') {
    throw new APIError('BAD_REQUEST', { message: 'Enter a password.' });
  }
  if (input.callbackURL !== undefined && input.callbackURL !== '/verify-email?verified=1') {
    throw new APIError('BAD_REQUEST', { message: 'Invalid verification destination.' });
  }
  return {
    name,
    email,
    password: input.password,
    ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
  };
}

export function createAuth(
  config: AuthConfig,
  database: PrismaClient,
  sendEmail = createAuthEmailSender(config),
) {
  const cookieName = 'vaartiva.pending-verification';
  const attributes = {
    path: '/api/auth',
    secure: config.production,
    sameSite: 'lax' as const,
    httpOnly: true,
    maxAge: 1800,
  };
  function registration(raw: string | false | null | undefined) {
    if (!raw) return null;
    try {
      const data: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
      if (
        !data ||
        typeof data !== 'object' ||
        !('expires' in data) ||
        typeof data.expires !== 'number' ||
        data.expires <= Date.now()
      )
        return null;
      if ('verified' in data && data.verified === true) return { verified: true };
      if (
        'email' in data &&
        'name' in data &&
        'retryAt' in data &&
        typeof data.email === 'string' &&
        typeof data.name === 'string' &&
        typeof data.retryAt === 'number'
      )
        return { email: data.email, name: data.name, retryAt: data.retryAt, expires: data.expires };
    } catch {
      return null;
    }
    return null;
  }
  const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return betterAuth({
    appName: 'Vaartiva',
    baseURL: config.publicOrigin,
    secret: config.secret,
    trustedOrigins: [config.publicOrigin, 'vaartiva://'],
    plugins: [
      bearer(),
      {
        id: 'pending-registration',
        endpoints: {
          pendingRegistration: createAuthEndpoint(
            '/pending-registration',
            { method: 'GET' },
            async (ctx) => {
              const value = registration(await ctx.getSignedCookie(cookieName, config.secret));
              ctx.setHeader('Cache-Control', 'private, no-store');
              return ctx.json(value ?? {});
            },
          ),
        },
      },
    ],
    database: prismaAdapter(database, { provider: 'postgresql', transaction: true }),
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: config.production,
      cookiePrefix: 'vaartiva',
      ipAddress: { ipAddressHeaders: ['x-vaartiva-client-ip'] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-up/email': { window: 60 * 15, max: 5 },
        '/sign-in/email': { window: 60, max: 10 },
        '/send-verification-email': { window: 60 * 15, max: 5 },
        '/request-password-reset': { window: 60 * 15, max: 5 },
      },
    },
    user: {
      fields: { name: 'displayName', image: 'authImage' },
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
    },
    account: { accountLinking: { enabled: false, disableImplicitLinking: true } },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: false,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail('reset', user.email, url);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail('verification', user.email, url);
      },
    },
    ...(config.google
      ? {
          socialProviders: {
            google: {
              clientId: config.google.clientId,
              clientSecret: config.google.clientSecret,
              requireEmailVerification: true,
              overrideUserInfoOnSignIn: false,
            },
          },
        }
      : {}),
    disabledPaths: [
      '/update-user',
      '/change-email',
      '/delete-user',
      '/link-social',
      '/unlink-account',
      '/set-password',
      '/change-password',
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/send-verification-email') {
          const pending = registration(await ctx.getSignedCookie(cookieName, config.secret));
          if (
            !pending?.email ||
            ctx.body?.email !== pending.email ||
            ctx.body?.callbackURL !== '/verify-email?verified=1'
          )
            throw new APIError('BAD_REQUEST', {
              message: 'Restart registration or sign in to request a new link.',
            });
          if (pending.retryAt > Date.now())
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Wait a minute before requesting a new link.',
            });
        }
        if (ctx.path === '/sign-up/email') {
          return { context: { ...ctx, body: normalizeSignup(ctx.body) } };
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const result = ctx.context.returned;
        if (
          (ctx.path === '/sign-up/email' && !(result instanceof APIError)) ||
          (ctx.path === '/sign-in/email' &&
            result instanceof APIError &&
            result.body?.code === 'EMAIL_NOT_VERIFIED')
        ) {
          // Use only values provided by this browser. Duplicate signup responses must never disclose stored names.
          const email = String(ctx.body.email).trim().toLowerCase();
          const name = ctx.path === '/sign-up/email' ? String(ctx.body.name).trim() : '';
          const previous = registration(await ctx.getSignedCookie(cookieName, config.secret));
          const retryAt = name
            ? Date.now() + 60000
            : previous?.email === email
              ? previous.retryAt
              : Date.now();
          await ctx.setSignedCookie(
            cookieName,
            encoded({ email, name, expires: Date.now() + 1800000, retryAt }),
            config.secret,
            attributes,
          );
        }
        if (ctx.path === '/send-verification-email' && !(result instanceof APIError)) {
          const pending = registration(await ctx.getSignedCookie(cookieName, config.secret));
          if (pending?.email)
            await ctx.setSignedCookie(
              cookieName,
              encoded({ ...pending, retryAt: Date.now() + 60000 }),
              config.secret,
              attributes,
            );
        }
        if (
          (ctx.path === '/sign-in/email' || ctx.path === '/sign-out') &&
          !(result instanceof APIError)
        ) {
          ctx.setCookie(cookieName, '', { ...attributes, maxAge: 0 });
        }
        if (
          ctx.path === '/verify-email' &&
          ctx.context.responseHeaders?.get('location') === '/verify-email?verified=1'
        ) {
          await ctx.setSignedCookie(
            cookieName,
            encoded({ verified: true, expires: Date.now() + 300000 }),
            config.secret,
            { ...attributes, maxAge: 300 },
          );
        }
        if (ctx.path === '/sign-in/email' && ctx.context.returned instanceof APIError) {
          const requestId = currentRequestId() ?? randomUUID();
          await database.$executeRaw`
            INSERT INTO security_events (event_type, actor_type, outcome, reason_code, request_id)
            VALUES ('auth.login.failed', 'ANONYMOUS', 'FAILURE', 'AUTHENTICATION_REJECTED', ${requestId}::uuid)
          `;
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({ data: { ...user, image: null } }),
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await database.user.findUnique({
              where: { id: session.userId },
              select: { lifecycleState: true },
            });
            if (user?.lifecycleState !== 'ACTIVE') {
              throw new APIError('UNAUTHORIZED', { message: 'Sign in to continue.' });
            }
          },
        },
      },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

let processAuth: AuthInstance | undefined;

export function getAuth(): AuthInstance {
  if (!processAuth) {
    const config = parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    processAuth = createAuth(config, getAuthDatabaseClient());
  }
  return processAuth;
}
