import {Button} from '@base-ui/react/button';
import {Check} from 'lucide-react';

import type {Place} from './catalog.ts';
import styles from './PlaceId.module.css';
import {useCopyText} from './use-copy-text.ts';

export function PlaceId({id}: {id: Place['id']}) {
  const {status, copy} = useCopyText(id);

  return (
    <>
      <Button
        className={styles.placeId}
        onClick={copy}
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
