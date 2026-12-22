import './style.css';

import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {NuqsAdapter} from 'nuqs/adapters/react';
import {createRoot} from 'react-dom/client';

import {App} from './App.tsx';

// Trackpad pinches arrive as Ctrl+wheel events or Safari gesture events.
window.addEventListener(
  'wheel',
  event => {
    if (event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
  {capture: true, passive: false},
);

for (const type of ['gesturestart', 'gesturechange']) {
  window.addEventListener(type, event => event.preventDefault(), {passive: false});
}

const queryClient = new QueryClient({
  defaultOptions: {queries: {staleTime: 30_000, retry: 1}},
});

createRoot(document.getElementById('root')!).render(
  <NuqsAdapter>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </NuqsAdapter>,
);
