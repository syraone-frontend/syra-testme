// Theme state (light / dark / system). Persists in localStorage under the
// `syraone:theme` key and keeps <html data-theme> + <meta name="theme-color">
// in sync. See DESIGN.md §11.
//
// First paint is handled by the inline script in index.html — this hook only
// drives user-initiated changes after mount.
import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'syraone:theme';
const COLORS = { light: '#ebe8e1', dark: '#111412' };

function effective(mode) {
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode;
}

function apply(mode) {
  const theme = effective(mode);
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', COLORS[theme]);
}

export function useTheme() {
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) || 'system'; }
    catch { return 'system'; }
  });

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* localStorage unavailable (private mode / quota) — no-op. */ }
    apply(mode);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => apply('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [mode]);

  const cycle = useCallback(() => {
    setMode((m) => (m === 'light' ? 'dark' : m === 'dark' ? 'system' : 'light'));
  }, []);

  return { mode, setMode, cycle, resolved: effective(mode) };
}

export default useTheme;
