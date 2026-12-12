import type { components } from '@vaartiva/contracts/business-api';

export type Profile = components['schemas']['Profile'];
export type Settings = components['schemas']['Settings'];

export class BusinessRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'BusinessRequestError';
  }
}

export async function businessRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  if (response.status === 401) {
    window.location.assign('/sign-in');
    throw new BusinessRequestError('Your session has expired. Sign in again.', 401);
  }
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const message =
      typeof payload === 'object' &&
      payload &&
      'error' in payload &&
      typeof payload.error === 'object' &&
      payload.error &&
      'message' in payload.error &&
      typeof payload.error.message === 'string'
        ? payload.error.message
        : 'The request could not be completed.';
    throw new BusinessRequestError(message, response.status);
  }
  return response.json() as Promise<T>;
}

export function accountRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return businessRequest<T>(`/me${path}`, init);
}

export function jsonRequest<T>(path: string, method: 'PATCH', body: unknown) {
  return accountRequest<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
