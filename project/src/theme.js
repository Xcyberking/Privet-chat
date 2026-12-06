import { useEffect, useState } from 'react';

export const THEME_PRESETS = [
  { name: 'Ocean', primary: '#2563eb', accent: '#06b6d4' },
  { name: 'Violet', primary: '#7c3aed', accent: '#c084fc' },
  { name: 'Emerald', primary: '#059669', accent: '#34d399' },
  { name: 'Sunset', primary: '#ea580c', accent: '#f59e0b' },
  { name: 'Rose', primary: '#e11d48', accent: '#fb7185' },
  { name: 'Slate', primary: '#334155', accent: '#38bdf8' },
];

const KEY = 'aslike-appearance-v2';

const read = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && typeof saved === 'object') {
      return { mode: saved.mode || 'system', preset: saved.preset || 'Ocean' };
    }
  } catch {
    /* ignore corrupted storage */
  }
  return { mode: 'system', preset: 'Ocean' };
};

/** Light / dark / system mode plus colour preset, persisted in localStorage. */
export function useAppearance() {
  const [state, setState] = useState(read);

  useEffect(() => {
    const root = document.documentElement;
    const preset = THEME_PRESETS.find((p) => p.name === state.preset) || THEME_PRESETS[0];
    root.style.setProperty('--primary', preset.primary);
    root.style.setProperty('--accent', preset.accent);

    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const apply = () => {
      const dark = state.mode === 'dark' || (state.mode === 'system' && media && media.matches);
      root.dataset.mode = dark ? 'dark' : 'light';
    };
    apply();

    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable (private mode) */
    }

    if (media && state.mode === 'system' && media.addEventListener) {
      media.addEventListener('change', apply);
      return () => media.removeEventListener('change', apply);
    }
    return undefined;
  }, [state]);

  return {
    mode: state.mode,
    preset: state.preset,
    setMode: (mode) => setState((s) => ({ ...s, mode })),
    setPreset: (preset) => setState((s) => ({ ...s, preset })),
    toggleMode: () =>
      setState((s) => {
        const isDark = document.documentElement.dataset.mode === 'dark';
        return { ...s, mode: isDark ? 'light' : 'dark' };
      }),
  };
}
