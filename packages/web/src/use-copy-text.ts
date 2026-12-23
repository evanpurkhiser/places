import {useEffect, useState} from 'react';

export function useCopyText(text: string) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (status !== 'copied') {
      return;
    }

    const timer = window.setTimeout(() => setStatus('idle'), 2000);

    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return {status, copy};
}
