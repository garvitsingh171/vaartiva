'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';

const subscribeToReceipt = () => () => {};
const getReceipt = () => sessionStorage.getItem('vaartiva-deletion-receipt') ?? '';
const getServerReceipt = () => '';

export default function AccountClosedPage() {
  const savedReceipt = useSyncExternalStore(subscribeToReceipt, getReceipt, getServerReceipt);
  const [enteredReceipt, setEnteredReceipt] = useState('');
  const receipt = enteredReceipt || savedReceipt;
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function checkStatus() {
    setError('');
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
  }

  return (
    <main className="settings-layout">
      <div className="settings-content">
        <h1>Account closure requested</h1>
        <p>
          Access to your account has ended. Cleanup is in progress. Save the receipt below to check
          the status after this browser session ends. Enter it here when you return.
        </p>
        <label>
          Deletion receipt
          <input
            value={receipt}
            onChange={(event) => setEnteredReceipt(event.target.value.trim())}
            onFocus={(event) => event.target.select()}
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          disabled={!/^[a-f0-9]{64}$/.test(receipt)}
          onClick={() => void checkStatus()}
        >
          Check cleanup status
        </button>
        {status && <p role="status">Status: {status}</p>}
        {error && <p role="alert">{error}</p>}
        <Link href="/">Return home</Link>
      </div>
    </main>
  );
}
