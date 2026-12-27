'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { components } from '@vaartiva/contracts/business-api';
import { accountRequest } from '../lib/account-api';

type ExportRequest = components['schemas']['DataExportRequest'];
type DeletionImpact = components['schemas']['DeletionImpact'];
type DeletionAcceptance = components['schemas']['DeletionAcceptance'];

function postAccount<T>(path: string, body: unknown): Promise<T> {
  return accountRequest<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function PrivacyDataSection() {
  const router = useRouter();
  const [exports, setExports] = useState<ExportRequest[]>([]);
  const [impact, setImpact] = useState<DeletionImpact | null>(null);
  const [exportCode, setExportCode] = useState('');
  const [deleteCode, setDeleteCode] = useState('');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [downloadId, setDownloadId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    const [exportList, deletionImpact] = await Promise.all([
      accountRequest<{ items: ExportRequest[] }>('/privacy/exports'),
      accountRequest<DeletionImpact>('/privacy/deletion/impact'),
    ]);
    setExports(exportList.items);
    setImpact(deletionImpact);
  }

  useEffect(() => {
    let active = true;
    void Promise.all([
      accountRequest<{ items: ExportRequest[] }>('/privacy/exports'),
      accountRequest<DeletionImpact>('/privacy/deletion/impact'),
    ])
      .then(([exportList, deletionImpact]) => {
        if (!active) return;
        setExports(exportList.items);
        setImpact(deletionImpact);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not load privacy settings.');
      });
    return () => {
      active = false;
    };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function requestCode(purpose: 'EXPORT' | 'DELETE') {
    await postAccount('/privacy/verification', { purpose });
    setMessage(
      `A ${purpose === 'EXPORT' ? 'data export' : 'deletion'} code was sent to your account email.`,
    );
  }

  async function verifyCode(purpose: 'EXPORT' | 'DELETE', code: string) {
    await postAccount('/privacy/verification/confirm', {
      purpose,
      code: code.trim().toLowerCase(),
    });
  }

  async function download(id: string) {
    const response = await fetch(`/me/privacy/exports/${id}/download`, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Vaartiva-Download': '1' },
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(payload?.error?.message ?? 'Export download is unavailable.');
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'vaartiva-data-export.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }

  return (
    <>
      <section className="settings-card" aria-labelledby="privacy-export-title">
        <h2 id="privacy-export-title">Privacy &amp; Data</h2>
        <h3>Download your information</h3>
        <p className="muted">
          The archive contains your account, preferences, provider types, memberships, personal
          meeting metadata, accepted invitation metadata, security activity, and avatar. It excludes
          credentials and other people’s private data.
        </p>
        {message && (
          <p role="status" className="form-success">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}{' '}
            {!impact && (
              <button type="button" disabled={busy} onClick={() => void run(refresh)}>
                Retry
              </button>
            )}
          </p>
        )}
        <div className="form-stack">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => requestCode('EXPORT'))}
          >
            Email an export confirmation code
          </button>
          <label>
            Export confirmation code
            <input
              autoComplete="one-time-code"
              value={exportCode}
              onChange={(event) => setExportCode(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={busy || !/^[a-f0-9]{32}$/i.test(exportCode.trim())}
            onClick={() =>
              void run(async () => {
                await verifyCode('EXPORT', exportCode);
                if (downloadId) {
                  await download(downloadId);
                  setDownloadId(null);
                  setMessage('Your download has started.');
                } else {
                  await postAccount('/privacy/exports', {});
                  setMessage('Your export is being prepared.');
                }
                setExportCode('');
                await refresh();
              })
            }
          >
            {downloadId ? 'Confirm and download' : 'Confirm and request export'}
          </button>
          {downloadId && (
            <button type="button" disabled={busy} onClick={() => setDownloadId(null)}>
              Cancel download
            </button>
          )}
        </div>
        <h3>Export requests</h3>
        <button type="button" disabled={busy} onClick={() => void run(refresh)}>
          Refresh status
        </button>
        {!impact ? (
          !error && <p role="status">Loading export requests…</p>
        ) : exports.length === 0 ? (
          <p className="muted">No export requests yet.</p>
        ) : (
          <ul>
            {exports.map((item) => (
              <li key={item.id}>
                <span>
                  {new Date(item.requestedAt).toLocaleString()} — {item.status}
                </span>
                {item.expiresAt && (
                  <span> · Available until {new Date(item.expiresAt).toLocaleString()}</span>
                )}
                {item.downloadAvailable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setDownloadId(item.id);
                        await requestCode('EXPORT');
                      })
                    }
                  >
                    Email code to download
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="settings-card danger-zone" aria-labelledby="privacy-delete-title">
        <h2 id="privacy-delete-title">Delete your account</h2>
        <p className="muted">
          Account access and sessions end as soon as deletion is accepted. Personal data and stored
          export files are cleaned afterward. Shared organization history and minimal audit evidence
          may remain. Copies already downloaded elsewhere cannot be recalled.
        </p>
        {impact?.blockers.length ? (
          <div role="alert">
            <p>Resolve organization ownership before deleting your account:</p>
            <ul>
              {impact.blockers.map((blocker) => (
                <li key={blocker.workspaceId}>{blocker.workspaceName}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {impact && (
          <p className="muted">
            {impact.impact.activeMemberships} active workspace memberships;{' '}
            {impact.impact.activeExports} active exports; avatar{' '}
            {impact.impact.avatarExists ? 'present' : 'absent'}.
          </p>
        )}
        <div className="form-stack">
          <button
            type="button"
            disabled={busy || !impact?.canProceed}
            onClick={() => void run(() => requestCode('DELETE'))}
          >
            Email a deletion confirmation code
          </button>
          <label>
            Deletion confirmation code
            <input
              autoComplete="one-time-code"
              value={deleteCode}
              onChange={(event) => setDeleteCode(event.target.value)}
            />
          </label>
          <label>
            Type DELETE MY ACCOUNT
            <input value={deletePhrase} onChange={(event) => setDeletePhrase(event.target.value)} />
          </label>
          <button
            type="button"
            className="danger-button"
            disabled={
              busy ||
              !impact?.canProceed ||
              !/^[a-f0-9]{32}$/i.test(deleteCode.trim()) ||
              deletePhrase !== 'DELETE MY ACCOUNT'
            }
            onClick={() =>
              void run(async () => {
                await verifyCode('DELETE', deleteCode);
                const accepted = await postAccount<DeletionAcceptance>('/privacy/deletion', {
                  confirmation: deletePhrase,
                });
                sessionStorage.setItem('vaartiva-deletion-receipt', accepted.receipt);
                router.push('/account-closed');
              })
            }
          >
            Confirm account deletion
          </button>
        </div>
      </section>
    </>
  );
}
