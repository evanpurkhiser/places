import 'maplibre-gl/dist/maplibre-gl.css';

import {useCallback, useEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {createPortal} from 'react-dom';

import {Button} from '@base-ui/react/button';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {Info, Maximize} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import Map, {
  Layer,
  Marker,
  Popup,
  Source,
  useControl,
  type MapRef,
} from 'react-map-gl/maplibre';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {labelLayout, pinImage, pinImageId} from './map-symbols.ts';
import {placeEmoji} from './place-icon.ts';
import type {Bounds} from './query.ts';
import {useCanHover} from './use-can-hover.ts';
import {useColorScheme} from './use-color-scheme.ts';

maplibregl.setWorkerUrl(workerUrl);

const home = {longitude: -74.002, latitude: 40.726, zoom: 13.2};
const locationOptions = {enableHighAccuracy: true};

const mapThemes = {
  light: {
    basemap: 'https://tiles.openfreemap.org/styles/liberty',
    labelFont: ['Noto Sans Regular'],
    label: '#111111',
    halo: '#ffffff',
    selection: '#ffffff',
  },
  dark: {
    basemap: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
    labelFont: ['Open Sans Regular', 'Noto Sans Regular'],
    label: '#ecedee',
    halo: '#17181a',
    selection: '#a7c49c',
  },
};

interface Props {
  places: Place[];
  fitResults: boolean;
  selected: Place | null;
  target: {place: Place; request: number} | null;
  onSelect: (place: Place) => void;
  onBoundsChange: (bounds: Bounds) => void;
  onUserLocationChange: (location: Point, accuracy: number) => void;
}

function useMapLocation(
  map: RefObject<MapRef | null>,
  loaded: boolean,
  onUserLocationChange: Props['onUserLocationChange'],
) {
  const focusUserOnFirstLocation = useRef(false);
  const [locationError, setLocationError] = useState('');
  const [userLocation, setUserLocation] = useState<Point | null>(null);
  const receiveLocation = useCallback(
    ({coords}: GeolocationPosition) => {
      const location = {
        longitude: coords.longitude,
        latitude: coords.latitude,
      };

      setLocationError('');
      setUserLocation(location);
      onUserLocationChange(location, coords.accuracy);
    },
    [onUserLocationChange],
  );
  const receiveLocationError = useCallback(({code}: GeolocationPositionError) => {
    setLocationError(
      code === 1
        ? 'Location access is blocked. Allow location access in your browser settings, then try again.'
        : 'Your location could not be found.',
    );
  }, []);

  useEffect(() => {
    const geolocation = navigator.geolocation;

    if (!loaded || !geolocation) {
      return;
    }

    const watchId = geolocation.watchPosition(
      position => {
        receiveLocation(position);

        const shouldFocus = focusUserOnFirstLocation.current;
        focusUserOnFirstLocation.current = false;

        if (!shouldFocus || !map.current) {
          return;
        }

        const {longitude, latitude, accuracy} = position.coords;
        const bounds = maplibregl.LngLatBounds.fromLngLat(
          new maplibregl.LngLat(longitude, latitude),
          accuracy,
        );
        map.current.fitBounds(bounds, {maxZoom: 15, duration: 700});
      },
      receiveLocationError,
      locationOptions,
    );

    return () => geolocation.clearWatch(watchId);
  }, [loaded, map, receiveLocation, receiveLocationError]);

  const setFocusOnNextLocation = useCallback((focus: boolean) => {
    focusUserOnFirstLocation.current = focus;
  }, []);

  return {
    locationError,
    userLocation,
    setFocusOnNextLocation,
  };
}

function getHoverTags(tags: Place['tags'] = []) {
  const primaryEmoji = placeEmoji(tags);

  return tags
    .filter(tag => tag.icon?.emoji && tag.icon.emoji !== primaryEmoji)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

function MapActions({
  canFit,
  onFit,
  onLocate,
  canLocate,
}: {
  canFit: boolean;
  onFit: () => void;
  onLocate: () => void;
  canLocate: boolean;
}) {
  const {actions, credits} = useControl(
    () => {
      const actions = document.createElement('div');
      actions.className = 'map-actions';
      const credits = document.createElement('div');
      credits.className = 'map-credits';
      const attribution = new maplibregl.AttributionControl({compact: false});

      return {
        actions,
        credits,
        onAdd(map: maplibregl.Map) {
          credits.append(attribution.onAdd(map));
          return actions;
        },
        onRemove() {
          attribution.onRemove();
          actions.remove();
        },
      };
    },
    {position: 'top-right'},
  );
  const mountCredits = useCallback(
    (element: HTMLDivElement | null) => {
      element?.append(credits);
    },
    [credits],
  );

  return createPortal(
    <>
      <Button
        title="Find my location"
        aria-label="Find my location"
        disabled={!canLocate}
        onClick={onLocate}
      >
        <span
          className="maplibregl-user-location-dot map-location-icon"
          aria-hidden="true"
        />
      </Button>
      <Button
        title="Fit current results"
        aria-label="Fit current results"
        disabled={!canFit}
        onClick={onFit}
      >
        <Maximize size={18} />
      </Button>
      <details className="map-attribution">
        <summary aria-label="Map attribution" title="Map attribution">
          <Info size={18} />
        </summary>
        <div ref={mountCredits} />
      </details>
    </>,
    actions,
  );
}

export function MapView({
  places,
  fitResults,
  selected,
  target,
  onSelect,
  onBoundsChange,
  onUserLocationChange,
}: Props) {
  const map = useRef<MapRef>(null);
  const container = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!container.current) {
      return;
    }

    const observer = new ResizeObserver(() => map.current?.resize());
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const canHover = useCanHover();
  const hoveredPlace = canHover
    ? places.find(place => place.id === hoveredId)
    : undefined;
  const hoverTags = getHoverTags(hoveredPlace?.tags);
  const colorScheme = useColorScheme();
  const theme = mapThemes[colorScheme];
  const data = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: places.map(place => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [place.coordinates.longitude, place.coordinates.latitude],
        },
        properties: {
          id: place.id,
          name: place.name,
          icon: pinImageId(colorScheme, placeEmoji(place.tags)),
          selected: place.id === selected?.id,
        },
      })),
    }),
    [colorScheme, places, selected?.id],
  );
  const [error, setError] = useState('');
  const {locationError, userLocation, setFocusOnNextLocation} = useMapLocation(
    map,
    loaded,
    onUserLocationChange,
  );

  const reportBounds = useCallback(() => {
    const bounds = map.current?.getBounds();

    if (bounds) {
      onBoundsChange({
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
        south: bounds.getSouth(),
      });
    }
  }, [onBoundsChange]);

  const selectedLatitude = selected?.coordinates.latitude;
  const selectedLongitude = selected?.coordinates.longitude;

  useEffect(() => {
    if (
      !map.current ||
      selectedLongitude === undefined ||
      selectedLatitude === undefined
    ) {
      return;
    }

    map.current.flyTo({
      center: [selectedLongitude, selectedLatitude],
      zoom: Math.max(map.current.getZoom(), 15),
      duration: 850,
    });
  }, [selected?.id, selectedLatitude, selectedLongitude]);

  useEffect(() => {
    if (!map.current || !target) {
      return;
    }

    const {longitude, latitude} = target.place.coordinates;
    map.current.flyTo({
      center: [longitude, latitude],
      zoom: Math.max(map.current.getZoom(), 15),
      duration: 850,
    });
  }, [target]);

  const fit = useCallback(() => {
    if (!map.current || !places.length) {
      return;
    }

    const bounds = new maplibregl.LngLatBounds();
    const center = map.current.getCenter().lng;

    for (const place of places) {
      const {longitude, latitude} = place.coordinates;
      bounds.extend([longitude + 360 * Math.round((center - longitude) / 360), latitude]);
    }

    map.current.fitBounds(bounds, {padding: 40, maxZoom: 15, duration: 700});
  }, [places]);

  useEffect(() => {
    if (fitResults && loaded) {
      setFocusOnNextLocation(false);
      fit();
    }
  }, [fitResults, fit, loaded, setFocusOnNextLocation]);

  return (
    <div ref={container} className="map-container">
      <Map
        ref={map}
        mapLib={maplibregl}
        initialViewState={home}
        style={{position: 'absolute', inset: 0}}
        mapStyle={theme.basemap}
        attributionControl={false}
        interactiveLayerIds={['place-icons', 'place-labels']}
        cursor={hoveredPlace ? 'pointer' : 'grab'}
        onMouseMove={
          canHover
            ? event => setHoveredId(event.features?.[0]?.properties.id ?? null)
            : undefined
        }
        onMouseLeave={() => setHoveredId(null)}
        onMoveStart={() => setHoveredId(null)}
        onClick={event => {
          const id = event.features?.[0]?.properties.id;
          const place = places.find(place => place.id === id);

          if (!place) {
            return;
          }

          if (event.originalEvent.metaKey) {
            window.open(googleMapsUrl(place), '_blank', 'noopener,noreferrer');
            return;
          }

          onSelect(place);
        }}
        onStyleData={({target}) => {
          if (
            colorScheme !== 'light' ||
            target.getLayer('building-3d')?.type !== 'fill-extrusion'
          ) {
            return;
          }

          target.removeLayer('building-3d');

          const footprints = target.getLayer('building');

          if (footprints?.type === 'fill') {
            target.setLayerZoomRange(footprints.id, footprints.minzoom, 24);
          }
        }}
        onLoad={event => {
          event.target.on('styleimagemissing', missing => {
            const image = pinImage(missing.id);

            if (image && !missing.target.hasImage(missing.id)) {
              missing.target.addImage(missing.id, image, {pixelRatio: 2});
            }
          });
          setFocusOnNextLocation(!fitResults);
          setLoaded(true);
          reportBounds();
        }}
        onMoveEnd={reportBounds}
        onResize={reportBounds}
        onError={() =>
          setError('The map could not load. Check your connection and WebGL support.')
        }
        onIdle={() => setError('')}
      >
        <MapActions
          canFit={places.length > 0}
          onFit={fit}
          canLocate={Boolean(userLocation)}
          onLocate={() => {
            if (userLocation) {
              map.current?.easeTo({
                center: [userLocation.longitude, userLocation.latitude],
              });
            }
          }}
        />
        {userLocation && (
          <Marker
            longitude={userLocation.longitude}
            latitude={userLocation.latitude}
            anchor="center"
          >
            <div
              className="maplibregl-user-location-dot"
              role="img"
              aria-label="Your location"
            />
          </Marker>
        )}
        <Source id="places" type="geojson" data={data}>
          <Layer
            id="place-labels"
            type="symbol"
            layout={{...labelLayout, 'text-font': theme.labelFont}}
            paint={{
              'text-color': theme.label,
              'text-halo-color': theme.halo,
              'text-halo-width': 1.5,
            }}
          />
          <Layer
            id="place-selection"
            type="circle"
            filter={['==', ['get', 'selected'], true]}
            paint={{
              'circle-radius': 15,
              'circle-color': theme.selection,
              'circle-opacity': 0.65,
            }}
          />
          {/* Icons are placed first so every pin reserves space before labels are placed. */}
          <Layer
            id="place-icons"
            type="symbol"
            layout={{
              'icon-image': ['get', 'icon'],
              'icon-size': 0.6,
              'icon-allow-overlap': true,
              'icon-ignore-placement': false,
              // The sprite includes space around the pin for its shadow.
              'icon-padding': 0,
              'symbol-sort-key': ['case', ['get', 'selected'], 1, 0],
            }}
          />
        </Source>
        {hoveredPlace && (
          <Popup
            longitude={hoveredPlace.coordinates.longitude}
            latitude={hoveredPlace.coordinates.latitude}
            anchor="bottom"
            offset={14}
            closeButton={false}
            closeOnClick={false}
            focusAfterOpen={false}
            className="place-icon-tooltip"
          >
            <div role="tooltip">
              <div className="place-tooltip-name">{hoveredPlace.name}</div>
              {hoverTags.length > 0 && (
                <div className="place-tooltip-icons">
                  {hoverTags.map(tag => (
                    <span key={tag.id} role="img" aria-label={tag.name}>
                      {tag.icon?.emoji}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Popup>
        )}
      </Map>
      {(error || locationError) && (
        <div className="map-error" role="alert">
          {error || locationError}
        </div>
      )}
    </div>
  );
}
