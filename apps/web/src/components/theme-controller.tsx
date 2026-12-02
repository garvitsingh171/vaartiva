'use client';

import { useEffect } from 'react';

export function applyTheme(theme: 'LIGHT' | 'DARK' | 'SYSTEM') {
  const dark =
    theme === 'DARK' ||
    (theme === 'SYSTEM' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function ThemeController() {
  useEffect(() => {
    const current = localStorage.getItem('vaartiva-theme');
    const theme = current === 'LIGHT' || current === 'DARK' ? current : 'SYSTEM';
    applyTheme(theme);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () =>
      applyTheme(
        (localStorage.getItem('vaartiva-theme') as 'LIGHT' | 'DARK' | 'SYSTEM') || 'SYSTEM',
      );
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return null;
}
