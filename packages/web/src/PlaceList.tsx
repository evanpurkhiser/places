import {useCallback, useRef, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {useVirtualizer} from '@tanstack/react-virtual';
import {Check, ClipboardCopy, ClipboardX, MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {mapColor} from './map-color.ts';
import type {PlaceStyles} from './place-styles.ts';
import {PlaceIcon} from './PlaceIcon.tsx';
import links from './PlaceLinks.module.css';
import styles from './PlaceList.module.css';
import {PlaceOpeningStatus} from './PlaceOpeningStatus.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useCopyText} from './use-copy-text.ts';
import {useOpenHours} from './use-open-hours.ts';
import {usePlaceRowActions} from './use-place-row-actions.ts';

function CopyPlaceReference({place}: {place: Place}) {
  const {status, copy} = useCopyText(`${place.name} [${place.id}]`);
  const Icon = {idle: ClipboardCopy, copied: Check, failed: ClipboardX}[status];

  return (
    <Button
      className={links.action}
      onClick={copy}
      title={status === 'failed' ? 'Copy failed. Try again' : 'Copy place name and ID'}
      aria-label={`Copy place name and ID for ${place.name}`}
    >
      <Icon size={14} />
      <span className={links.copyConfirmation} role="status">
        {status === 'copied' && 'Place name and ID copied'}
        {status === 'failed' && 'Copy failed'}
      </span>
    </Button>
  );
}

export function PlaceList({
  places,
  placeStyles,
  pending,
  onSelect,
  onLocate,
  children,
}: {
  places: Place[];
  placeStyles: PlaceStyles;
  pending: boolean;
  onSelect: (place: Place) => void;
  onLocate: (place: Place) => void;
  children: ReactNode;
}) {
  const getOpeningStatus = useOpenHours();
  const scrollElement = useRef<HTMLDivElement>(null);
  const {cancelHold, getRowButtonProps} = usePlaceRowActions({onSelect, onLocate});
  const getItemKey = useCallback((index: number) => places[index]!.id, [places]);
  const virtualizer = useVirtualizer({
    count: places.length,
    getScrollElement: () => scrollElement.current,
    getItemKey,
    estimateSize: () => 100,
    overscan: 5,
  });

  return (
    <div
      className={styles.list}
      ref={scrollElement}
      aria-busy={pending}
      onScroll={cancelHold}
    >
      <div
        role="list"
        aria-label="Saved places"
        className={styles.items}
        style={{height: virtualizer.getTotalSize()}}
      >
        {virtualizer.getVirtualItems().map(item => {
          const place = places[item.index]!;
          const style = placeStyles.get(place.id);

          return (
            <div
              className={styles.row}
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              role="listitem"
              aria-posinset={item.index + 1}
              aria-setsize={places.length}
              style={{
                transform: `translateY(${item.start}px)`,
              }}
            >
              <span className={styles.category} style={{opacity: style?.opacity}}>
                <PlaceIcon place={place} size={18} />
                {style?.color && (
                  <span
                    className={styles.color}
                    style={{backgroundColor: mapColor(style.color)}}
                  />
                )}
              </span>
              <span className={styles.text}>
                <Button className={styles.open} {...getRowButtonProps(place)}>
                  <strong>{place.name}</strong>
                </Button>
                <PlaceOpeningStatus status={getOpeningStatus(place)} />
                <PlaceTags place={place} />
              </span>
              <div className={links.group}>
                <PlaceSources place={place} />
                <a
                  className={links.action}
                  href={googleMapsUrl(place)}
                  target="_blank"
                  rel="noreferrer"
                  title="Open in Google Maps"
                  aria-label={`Open ${place.name} in Google Maps`}
                >
                  <MapPin size={14} />
                </a>
                <CopyPlaceReference place={place} />
              </div>
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
}
