import {useEffect, useState} from 'react';

import {Button} from '@base-ui/react/button';
import {ArrowLeft, ArrowUpRight, Check, MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {Note} from './Note.tsx';
import styles from './PlaceDetails.module.css';
import {PlaceIcon} from './PlaceIcon.tsx';
import {PlaceOpeningStatus} from './PlaceOpeningStatus.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useOpenHours} from './use-open-hours.ts';

const savedDateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'long'});
const savedByFormat = new Intl.ListFormat(undefined, {type: 'conjunction'});

function PlaceId({id}: {id: Place['id']}) {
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

export function PlaceDetails({place, onClose}: {place: Place; onClose: () => void}) {
  const getOpeningStatus = useOpenHours();
  const savedAt = place.savedBy[0]?.savedAt ?? place.createdAt;
  const saverNames = place.savedBy.map(({username}) =>
    username.replace(/^\p{L}/u, initial => initial.toLocaleUpperCase()),
  );
  const savedBy = savedByFormat.format(saverNames);

  return (
    <>
      <div className={styles.top}>
        <Button className={styles.textButton} onClick={onClose}>
          <ArrowLeft size={16} />
          Places
        </Button>
      </div>
      <div className={styles.heading}>
        <span className={styles.largeCategory}>
          <PlaceIcon place={place} size={22} />
        </span>
        <h1>
          {place.name} <PlaceSources place={place} />
        </h1>
        <p className={styles.address}>
          <MapPin size={14} aria-hidden="true" />
          {place.formattedAddress}
        </p>
        <PlaceOpeningStatus status={getOpeningStatus(place)} />
      </div>
      <div className={styles.content}>
        <div>
          <PlaceTags key={place.id} place={place} />
        </div>
        {place.userNote && <Note>{place.userNote}</Note>}
        <div className={styles.saved}>
          <p>
            Saved{' '}
            <time dateTime={savedAt}>{savedDateFormat.format(new Date(savedAt))}</time>
            {savedBy && ` by ${savedBy}`}
          </p>
          <PlaceId key={place.id} id={place.id} />
        </div>
        <a
          className={styles.externalLink}
          href={googleMapsUrl(place)}
          target="_blank"
          rel="noreferrer"
        >
          Open in Google Maps
          <ArrowUpRight size={17} />
        </a>
      </div>
    </>
  );
}
