import { Router } from 'express';

export function createHealthRouter(check: () => Promise<void>, timeoutMs = 2000) {
  const healthRouter = Router();

  healthRouter.get('/health', (_request, response) => {
    response.status(200).json({
      status: 'ok',
      service: 'vaartiva-api',
    });
  });

  // Coalesce concurrent probes, even after HTTP timeout, until the real checks settle.
  let pending: Promise<boolean> | undefined;
  healthRouter.get('/ready', async (_request, response) => {
    pending ??= Promise.resolve()
      .then(check)
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        pending = undefined;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const ready = await Promise.race([pending, timeout]);
    clearTimeout(timer);
    response
      .set('Cache-Control', 'no-store')
      .status(ready ? 200 : 503)
      .json({ status: ready ? 'ready' : 'unavailable' });
  });
  return healthRouter;
}
