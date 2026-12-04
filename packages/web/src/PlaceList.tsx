import {useCallback, useRef, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {useVirtualizer} from '@tanstack/react-virtual';
import {LocateFixed, MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {PlaceIcon} from './PlaceIcon.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useOpenHours} from './use-open-hours.ts';

export function PlaceList({
  places,
  pending,
  onSelect,
  onLocate,
  children,
}: {
  places: Place[];
  pending: boolean;
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
  children: ReactNode;
}) {
  const getOpeningStatus = useOpenHours();
  const scrollElement = useRef<HTMLDivElement>(null);
  const getItemKey = useCallback((index: number) => places[index]!.id, [places]);
  const virtualizer = useVirtualizer({
    count: places.length,
    getScrollElement: () => scrollElement.current,
    getItemKey,
    estimateSize: () => 100,
    overscan: 5,
  });

  return (
    <div className="place-list" ref={scrollElement} aria-busy={pending}>
      <div
        role="list"
        aria-label="Saved places"
        style={{height: virtualizer.getTotalSize(), position: 'relative', width: '100%'}}
      >
        {virtualizer.getVirtualItems().map(item => {
          const place = places[item.index]!;
          const status = getOpeningStatus(place);

          return (
            <div
              className="place-row"
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              role="listitem"
              aria-posinset={item.index + 1}
              aria-setsize={places.length}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                transform: `translateY(${item.start}px)`,
              }}
            >
              <span className="place-category">
                <PlaceIcon place={place} size={18} />
              </span>
              <span className="place-text">
                <Button className="place-open" onClick={() => onSelect(place)}>
                  <strong>{place.name}</strong>
                </Button>
                {status && (
                  <span className="place-status" data-status={status.kind}>
                    <span className="place-status-label">{status.label}</span>
                    {status.detail && ` · ${status.detail}`}
                  </span>
                )}
                <PlaceTags place={place} />
              </span>
              <div className="place-links">
                <PlaceSources place={place} />
                <a
                  className="place-google-maps"
                  href={googleMapsUrl(place)}
                  target="_blank"
                  rel="noreferrer"
                  title="Open in Google Maps"
                  aria-label={`Open ${place.name} in Google Maps`}
                >
                  <MapPin size={14} />
                </a>
              </div>
              <Button
                className="place-locate"
                title="Show on map"
                aria-label={`Show ${place.name} on map`}
                onClick={() => onLocate(place)}
              >
                <LocateFixed size={14} />
              </Button>
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
}
