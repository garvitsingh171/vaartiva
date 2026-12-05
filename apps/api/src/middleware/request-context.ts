import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

const requestContext = new AsyncLocalStorage<{ requestId: string }>();

export const correlateRequest: RequestHandler = (_request, response, next) => {
  const requestId = randomUUID();
  response.setHeader('X-Request-Id', requestId);
  requestContext.run({ requestId }, next);
};

export function currentRequestId(): string | undefined {
  return requestContext.getStore()?.requestId;
}
