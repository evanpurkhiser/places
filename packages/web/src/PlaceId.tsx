import {useEffect, useState} from 'react';

import {Button} from '@base-ui/react/button';
import {Check} from 'lucide-react';

import type {Place} from './catalog.ts';
import styles from './PlaceId.module.css';

export function PlaceId({id}: {id: Place['id']}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (status !== 'copied') {
      return;
    }

    const timer = window.setTimeout(() => setStatus('idle'), 2000);

    return () => window.clearTimeout(timer);
  }, [status]);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(id);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      <Button
        className={styles.placeId}
        onClick={copyId}
        title={`Copy place UUID ${id}`}
        aria-label={`Copy place UUID ${id}`}
      >
        <code>{status === 'failed' ? id : id.slice(0, 8)}</code>
        {status === 'copied' && <Check size={14} />}
      </Button>
      <div role="status">
        {status === 'copied' && (
          <span className={styles.copyConfirmation}>UUID copied</span>
        )}
        {status === 'failed' && 'Copy failed. Select the UUID to copy it manually.'}
      </div>
    </>
  );
}
