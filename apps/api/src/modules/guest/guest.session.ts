import type { RequestHandler, Response } from 'express';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { digestToken } from '../access/opaque-token.js';

const cookieName = 'vaartiva_guest_session';
const browserPath = '/api/business/guest';

export interface GuestPrincipal {
  kind: 'guest';
  guestId: string;
  sessionId: string;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  displayName: string;
  status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'CANCELLED' | 'EXPIRED';
}

function cookieValue(header: string | undefined): string | undefined {
  return header
    ?.split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
}

export function setGuestCookie(
  response: Response,
  token: string,
  expiresAt: Date,
  production: boolean,
) {
  response.cookie(cookieName, token, {
    httpOnly: true,
    secure: production,
    sameSite: 'strict',
    path: browserPath,
    expires: expiresAt,
  });
}

export function clearGuestCookie(response: Response, production: boolean) {
  response.clearCookie(cookieName, {
    httpOnly: true,
    secure: production,
    sameSite: 'strict',
    path: browserPath,
  });
}

export function requireGuestSession(database: PrismaClient): RequestHandler {
  return async (request, _response, next) => {
    try {
      const token = cookieValue(request.headers.cookie);
      if (!token) throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session required.');
      let digest: string;
      try {
        digest = digestToken('gs', token);
      } catch {
        throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session required.');
      }
      const session = await withAuthorizationContext(
        database,
        { kind: 'token', purpose: 'guest_verify', tokenHash: digest },
        async (tx) => {
          const row = await tx.guestSession.findUnique({
            where: { tokenHash: digest },
            include: { guest: { include: { meeting: { select: { status: true } } } } },
          });
          if (!row?.guest.occurrenceId) return { row, occurrenceValid: true };
          const check = await tx.$queryRaw<{ valid: boolean }[]>`
            SELECT vaartiva_occurrence_admission_valid(${row.guest.occurrenceId}::uuid) AS valid`;
          return { row, occurrenceValid: check[0]?.valid === true };
        },
      );
      if (!session.row || session.row.revokedAt || session.row.expiresAt <= new Date()) {
        throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session expired.');
      }
      const guest = session.row.guest;
      const status =
        !session.occurrenceValid ||
        guest.expiresAt <= new Date() ||
        guest.meeting.status === 'ENDED' ||
        guest.meeting.status === 'CANCELLED'
          ? ('EXPIRED' as const)
          : guest.status;
      request.guestPrincipal = {
        kind: 'guest',
        guestId: guest.id,
        sessionId: session.row.id,
        workspaceId: guest.workspaceId,
        meetingId: guest.meetingId,
        occurrenceId: guest.occurrenceId,
        displayName: guest.displayName,
        status,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireAdmittedGuest: RequestHandler = (request, _response, next) => {
  if (request.guestPrincipal?.status !== 'ADMITTED') {
    next(new AppError(403, 'GUEST_NOT_ADMITTED', 'Guest admission is required.'));
    return;
  }
  next();
};
