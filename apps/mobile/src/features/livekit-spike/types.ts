export type SpikeState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnecting'
  | 'disconnected'
  | 'failed';

export type DiagnosticEvent = {
  id: string;
  elapsedMs: number;
  name: string;
  detail?: string;
};
