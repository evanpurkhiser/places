import {useSyncExternalStore} from 'react';

const hover = '(hover: hover)';

function subscribe(onChange: () => void) {
  const input = window.matchMedia(hover);
  input.addEventListener('change', onChange);
  return () => input.removeEventListener('change', onChange);
}

function getCanHover() {
  return window.matchMedia(hover).matches;
}

export function useCanHover() {
  return useSyncExternalStore(subscribe, getCanHover);
}
