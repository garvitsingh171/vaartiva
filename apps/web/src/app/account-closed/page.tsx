'use client';

import { useState, useSyncExternalStore } from 'react';
import { AuthShell } from '../../components/auth-shell';
import Link from 'next/link';

const subscribeToReceipt = () => () => {};
const getReceipt = () => sessionStorage.getItem('vaartiva-deletion-receipt') ?? '';
const getServerReceipt = () => '';

export default function AccountClosedPage() {
  const savedReceipt = useSyncExternalStore(subscribeToReceipt, getReceipt, getServerReceipt);
  const [busy, setBusy] = useState(false);
  const [enteredReceipt, setEnteredReceipt] = useState<string | null>(null);
  const receipt = enteredReceipt ?? savedReceipt;
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function checkStatus() {
    if (busy) return;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const response = await fetch('/privacy/deletion/receipt', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt }),
      });
      const payload = (await response.json()) as { status?: string; error?: { message?: string } };
      if (!response.ok) {
        setError(payload.error?.message ?? 'Receipt status is unavailable.');
        return;
      }
      setStatus(payload.status ?? '');
    } catch {
      setError('Could not check the receipt. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Account closure requested"
      description="Account access has ended. Keep your receipt to check cleanup after this browser session ends."
    >
      <div className="form-stack">
        <label>
          Deletion receipt
          <input
            value={receipt}
            disabled={busy}
            onChange={(event) => {
              setStatus('');
              setError('');
              setEnteredReceipt(event.target.value.trim());
            }}
            onFocus={(event) => event.target.select()}
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !/^[a-f0-9]{64}$/.test(receipt)}
          onClick={() => void checkStatus()}
        >
          {busy ? 'Checking…' : 'Check cleanup status'}
        </button>
        {status && <p role="status">Status: {status}</p>}
        {error && <p role="alert">{error}</p>}
        <Link href="/">Return home</Link>
      </div>
    </AuthShell>
  );
}
