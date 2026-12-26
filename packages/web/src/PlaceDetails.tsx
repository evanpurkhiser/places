import {Button} from '@base-ui/react/button';
import {ArrowLeft, ArrowUpRight} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {Note} from './Note.tsx';
import styles from './PlaceDetails.module.css';
import {PlaceIcon} from './PlaceIcon.tsx';
import {PlaceId} from './PlaceId.tsx';
import {PlaceOpeningStatus} from './PlaceOpeningStatus.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useRetainPlace} from './ResultsContext.tsx';
import {useOpenHours} from './use-open-hours.ts';

const savedDateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'long'});
const savedByFormat = new Intl.ListFormat(undefined, {type: 'conjunction'});

export function PlaceDetails({place, onClose}: {place: Place; onClose: () => void}) {
  useRetainPlace(place.id);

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
        <h1>{place.name}</h1>
        <PlaceSources place={place} />
        <PlaceOpeningStatus place={place} status={getOpeningStatus(place)} />
      </div>
      <div className={styles.content}>
        <div>
          <PlaceTags key={place.id} place={place} />
        </div>
        <p className={styles.address}>{place.formattedAddress}</p>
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
