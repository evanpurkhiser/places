import {Button} from '@base-ui/react/button';
import {ArrowLeft, ArrowUpRight, MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {Note} from './Note.tsx';
import {PlaceIcon} from './PlaceIcon.tsx';
import {PlaceOpeningStatus} from './PlaceOpeningStatus.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useOpenHours} from './use-open-hours.ts';

const savedDateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'long'});
const savedByFormat = new Intl.ListFormat(undefined, {type: 'conjunction'});

export function PlaceDetails({place, onClose}: {place: Place; onClose: () => void}) {
  const getOpeningStatus = useOpenHours();
  const savedAt = place.savedBy[0]?.savedAt ?? place.createdAt;
  const saverNames = place.savedBy.map(({username}) =>
    username.replace(/^\p{L}/u, initial => initial.toLocaleUpperCase()),
  );
  const savedBy = savedByFormat.format(saverNames);

  return (
    <>
      <div className="detail-top">
        <Button className="text-button" onClick={onClose}>
          <ArrowLeft size={16} />
          Places
        </Button>
      </div>
      <div className="detail-heading">
        <span className="large-category">
          <PlaceIcon place={place} size={22} />
        </span>
        <h1>
          {place.name} <PlaceSources place={place} />
        </h1>
        <p className="detail-address">
          <MapPin size={14} aria-hidden="true" />
          {place.formattedAddress}
        </p>
        <PlaceOpeningStatus status={getOpeningStatus(place)} />
      </div>
      <div className="detail-content">
        <div>
          <PlaceTags key={place.id} place={place} />
        </div>
        {place.userNote && <Note>{place.userNote}</Note>}
        <p className="detail-saved">
          Saved{' '}
          <time dateTime={savedAt}>{savedDateFormat.format(new Date(savedAt))}</time>
          {savedBy && ` by ${savedBy}`}
        </p>
        <a
          className="external-link"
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
