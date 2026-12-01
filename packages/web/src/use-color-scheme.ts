import {useSyncExternalStore} from 'react';

// TODO: Use a shared useMedia hook when one is available.
const darkColorScheme = '(prefers-color-scheme: dark)';

function subscribe(onChange: () => void) {
  const preference = window.matchMedia(darkColorScheme);
  preference.addEventListener('change', onChange);
  return () => preference.removeEventListener('change', onChange);
}

function getColorScheme(): 'light' | 'dark' {
  return window.matchMedia(darkColorScheme).matches ? 'dark' : 'light';
}

export function useColorScheme() {
  return useSyncExternalStore(subscribe, getColorScheme);
}
