import type { AuthPrincipal } from './require-auth.js';
import type { GuestPrincipal } from '../modules/guest/guest.session.js';

declare global {
  namespace Express {
    interface Request {
      principal?: AuthPrincipal;
      guestPrincipal?: GuestPrincipal;
    }
  }
}
