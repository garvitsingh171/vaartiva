'use client';

import { useEffect } from 'react';

type Theme = 'LIGHT' | 'DARK' | 'SYSTEM';

function preference(): Theme {
  try {
    const stored = localStorage.getItem('vaartiva-theme');
    if (stored === 'LIGHT' || stored === 'DARK') return stored;
  } catch {
    // System appearance still works when browser storage is restricted.
  }
  return 'SYSTEM';
}

function renderTheme(theme: Theme) {
  const dark =
    theme === 'DARK' ||
    (theme === 'SYSTEM' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function applyTheme(theme: Theme) {
  renderTheme(theme);
  try {
    localStorage.setItem('vaartiva-theme', theme);
  } catch {
    // The account preference has already been persisted by the API.
  }
}

export function ThemeController() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => renderTheme(preference());
    update();
    media.addEventListener('change', update);
    window.addEventListener('storage', update);
    return () => {
      media.removeEventListener('change', update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return null;
}
