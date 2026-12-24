'use client';
import { useEffect, useState } from 'react';
import { businessRequest } from '../lib/account-api';
import type { ActionExecutionView } from '@vaartiva/contracts/connectors';
export function DriveImportStatus({
  workspaceId,
  proposalId,
}: {
  workspaceId: string;
  proposalId: string;
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [message, setMessage] = useState(
    'Import pending; no processed document has been confirmed.',
  );
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const result = await businessRequest<{ executions: ActionExecutionView[] }>(
        `${base}/action-executions`,
        { signal: controller.signal },
      );
      const row = result.executions.find((e) => e.proposalId === proposalId);
      if (!row || row.status !== 'SUCCEEDED' || !row.result) return;
      const doc = await businessRequest<{ versions: { status: string; scanStatus: string }[] }>(
        `${base}/knowledge/documents/${encodeURIComponent(row.result.resourceId)}`,
        { signal: controller.signal },
      );
      const version = doc.versions[0];
      if (!version || controller.signal.aborted) return;
      setMessage(
        version.status === 'READY' && version.scanStatus === 'CLEAN'
          ? 'Imported snapshot processed and scanned clean. Authorized evidence is available; vector indexing depends on the existing embedding configuration.'
          : `Knowledge processing: ${version.status}. Scan: ${version.scanStatus}. Unscanned, rejected or failed content is unavailable to AI retrieval.`,
      );
    };
    const refresh = () =>
      load().catch(() => {
        if (!controller.signal.aborted)
          setMessage(
            'Import status unavailable. Current source and connection authorization is required.',
          );
      });
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [base, proposalId]);
  return <p role="status">{message}</p>;
}
