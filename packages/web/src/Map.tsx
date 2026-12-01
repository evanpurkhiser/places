import 'maplibre-gl/dist/maplibre-gl.css';

import {useCallback, useEffect, useMemo, useRef, useState, type RefObject} from 'react';

import {Button} from '@base-ui/react/button';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {House, Layers, Maximize, Minus, Plus} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import Map, {
  GeolocateControl,
  Layer,
  Marker,
  Popup,
  Source,
  type MapRef,
} from 'react-map-gl/maplibre';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {labelLayout, pinImage, pinImageId} from './map-symbols.ts';
import {placeEmoji} from './place-icon.ts';
import type {Bounds} from './query.ts';

maplibregl.setWorkerUrl(workerUrl);

const home = {longitude: -74.002, latitude: 40.726, zoom: 13.2};
const locationOptions = {enableHighAccuracy: true};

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
    ({coords}: Pick<GeolocationPosition, 'coords'>) => {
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
  const receiveLocationError = useCallback(
    ({code}: Pick<GeolocationPositionError, 'code'>) => {
      setLocationError(
        code === 1
          ? 'Location access is blocked. Allow location access in your browser settings, then try again.'
          : 'Your location could not be found. Try the location button again.',
      );
    },
    [],
  );

  useEffect(() => {
    if (!loaded) {
      return;
    }

    const watchId = window.navigator.geolocation.watchPosition(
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

    return () => window.navigator.geolocation.clearWatch(watchId);
  }, [loaded, map, receiveLocation, receiveLocationError]);

  const setFocusOnNextLocation = useCallback((focus: boolean) => {
    focusUserOnFirstLocation.current = focus;
  }, []);

  return {
    locationError,
    userLocation,
    receiveLocation,
    receiveLocationError,
    setFocusOnNextLocation,
  };
}

function getHoverTags(tags: Place['tags'] = []) {
  const primaryEmoji = placeEmoji(tags);

  return tags
    .filter(tag => tag.icon?.emoji && tag.icon.emoji !== primaryEmoji)
    .toSorted((a, b) => a.name.localeCompare(b.name));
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
  const hoveredPlace = places.find(place => place.id === hoveredId);
  const hoverTags = getHoverTags(hoveredPlace?.tags);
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
          icon: pinImageId(placeEmoji(place.tags)),
          selected: place.id === selected?.id,
        },
      })),
    }),
    [places, selected?.id],
  );
  const [dark, setDark] = useState(false);
  const [error, setError] = useState('');
  const {
    locationError,
    userLocation,
    receiveLocation,
    receiveLocationError,
    setFocusOnNextLocation,
  } = useMapLocation(map, loaded, onUserLocationChange);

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
        mapStyle={`https://basemaps.cartocdn.com/gl/${dark ? 'dark-matter' : 'voyager'}-gl-style/style.json`}
        attributionControl={{compact: true}}
        interactiveLayerIds={['place-icons', 'place-labels']}
        cursor={hoveredPlace ? 'pointer' : 'grab'}
        onMouseMove={event => setHoveredId(event.features?.[0]?.properties.id ?? null)}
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
        <GeolocateControl
          position="top-right"
          positionOptions={locationOptions}
          showUserLocation={false}
          onGeolocate={receiveLocation}
          onError={receiveLocationError}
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
            layout={labelLayout}
            paint={{
              'text-color': '#111111',
              'text-halo-color': '#ffffff',
              'text-halo-width': 1.5,
            }}
          />
          <Layer
            id="place-selection"
            type="circle"
            filter={['==', ['get', 'selected'], true]}
            paint={{
              'circle-radius': 15,
              'circle-color': '#ffffff',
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
              'icon-padding': 2,
              'symbol-sort-key': ['case', ['get', 'selected'], 1, 0],
            }}
          />
        </Source>
        {hoveredPlace && (
          <Popup
            longitude={hoveredPlace.coordinates.longitude}
            latitude={hoveredPlace.coordinates.latitude}
            anchor="bottom"
            offset={12}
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
      <div className="map-controls">
        <Button
          title="Fit current results"
          aria-label="Fit current results"
          disabled={!places.length}
          onClick={fit}
        >
          <Maximize size={18} />
        </Button>
        <Button
          title="Back to New York"
          aria-label="Back to New York"
          onClick={() =>
            map.current?.flyTo({center: [home.longitude, home.latitude], zoom: home.zoom})
          }
        >
          <House size={19} />
        </Button>
        <div className="zoom-controls">
          <Button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>
            <Plus size={20} />
          </Button>
          <Button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>
            <Minus size={20} />
          </Button>
        </div>
      </div>
      <Button className="map-style" onClick={() => setDark(!dark)}>
        <Layers size={16} />
        {dark ? 'Light map' : 'Dark map'}
      </Button>
    </div>
  );
}
