import {useCallback, useEffect, useRef, type PointerEvent, type ReactNode} from 'react';

import {Button} from '@base-ui/react/button';
import {useVirtualizer} from '@tanstack/react-virtual';
import {MapPin} from 'lucide-react';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {PlaceIcon} from './PlaceIcon.tsx';
import {PlaceSources} from './PlaceSources.tsx';
import {PlaceTags} from './PlaceTags.tsx';
import {useOpenHours} from './use-open-hours.ts';

const holdDuration = 500;
const holdMoveTolerance = 8;

type RowPress =
  | {kind: 'pending'; pointerId: number; x: number; y: number; timer: number}
  | {kind: 'located'; button: HTMLButtonElement};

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
  const press = useRef<RowPress | null>(null);
  const cancelHold = useCallback(() => {
    if (press.current?.kind === 'pending') {
      window.clearTimeout(press.current.timer);
      press.current = null;
    }
  }, []);

  useEffect(() => cancelHold, [cancelHold]);

  function startHold(event: PointerEvent<HTMLButtonElement>, place: Place) {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }

    cancelHold();
    press.current = null;

    if (event.shiftKey) {
      return;
    }

    const {currentTarget: button, pointerId, clientX: x, clientY: y} = event;
    const timer = window.setTimeout(() => {
      if (!button.isConnected) {
        press.current = null;
        return;
      }

      press.current = {kind: 'located', button};
      onLocate(place);
    }, holdDuration);

    press.current = {kind: 'pending', pointerId, x, y, timer};
  }

  function trackHold(event: PointerEvent<HTMLButtonElement>) {
    const current = press.current;

    if (
      current?.kind === 'pending' &&
      current.pointerId === event.pointerId &&
      Math.hypot(event.clientX - current.x, event.clientY - current.y) > holdMoveTolerance
    ) {
      cancelHold();
    }
  }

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
      className="place-list"
      ref={scrollElement}
      aria-busy={pending}
      onScroll={cancelHold}
    >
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
                <Button
                  className="place-open"
                  aria-keyshortcuts="Shift+Enter"
                  onPointerDown={event => startHold(event, place)}
                  onPointerMove={trackHold}
                  onPointerUp={cancelHold}
                  onPointerCancel={cancelHold}
                  onPointerLeave={cancelHold}
                  onKeyDown={event => {
                    if (event.shiftKey && event.key === 'Enter') {
                      event.preventDefault();

                      if (!event.repeat) {
                        onLocate(place);
                      }
                    }
                  }}
                  onClick={event => {
                    const current = press.current;

                    // Releasing a completed hold can still generate a click.
                    if (
                      event.detail > 0 &&
                      current?.kind === 'located' &&
                      current.button === event.currentTarget
                    ) {
                      press.current = null;
                      return;
                    }

                    if (event.shiftKey) {
                      onLocate(place);
                    } else {
                      onSelect(place);
                    }
                  }}
                >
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
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
}
