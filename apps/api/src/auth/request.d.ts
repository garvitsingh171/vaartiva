import type { AuthPrincipal } from './require-auth.js';

declare global {
  namespace Express {
    interface Request {
      principal?: AuthPrincipal;
    }
  }
}
