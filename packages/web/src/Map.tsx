import 'maplibre-gl/dist/maplibre-gl.css';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {createPortal} from 'react-dom';

import {Button} from '@base-ui/react/button';
import type {MapResult} from '@places/common/contract/place';
import type {Point} from '@places/common/filter-engine/values/geographic-point';
import {mapUrlKeys, mapUrlParams} from '@places/common/map-url';
import {Info, Maximize} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import {useQueryState, useQueryStates} from 'nuqs';
import Map, {
  Layer,
  Marker,
  Popup,
  Source,
  useControl,
  useMap,
  type MapRef,
} from 'react-map-gl/maplibre';

import type {Place} from './catalog.ts';
import {googleMapsUrl} from './google-maps.ts';
import {readLastLocation, saveLastLocation} from './last-location.ts';
import {areaFeatures} from './map-areas.ts';
import {
  labelLayout,
  pinProperties,
  pinStylesById,
  registerMapImages,
} from './map-symbols.ts';
import styles from './Map.module.css';
import {placeEmoji} from './place-icon.ts';
import {hasFitTargets, resultBounds, type Bounds} from './query.ts';
import {useCanHover} from './use-can-hover.ts';
import {useColorScheme} from './use-color-scheme.ts';

maplibregl.setWorkerUrl(workerUrl);

const home = {longitude: -74.002, latitude: 40.726, zoom: 13.2};
const locationOptions = {enableHighAccuracy: true};

const mapThemes = {
  light: {
    onStyleData: undefined,
    basemap: 'voyager',
    label: '#111111',
    halo: '#ffffff',
    selection: '#ffffff',
  },
  dark: {
    onStyleData: styleDarkBasemap,
    basemap: 'dark-matter',
    label: '#ecedee',
    halo: '#17181a',
    selection: '#a7c49c',
  },
};

const graphiteFills = new globalThis.Map<string, string>([
  ['landcover', '#3e5941'],
  ['park_national_park', '#3e5941'],
  ['park_nature_reserve', '#3e5941'],
  ['landuse', '#39493a'],
  ['landuse_residential', 'rgba(0, 0, 0, 0.12)'],
  ['water', '#264858'],
]);

function styleDarkBasemap({target: map}: maplibregl.MapStyleDataEvent) {
  const background = '#1a1a1c';

  // Paint changes also trigger styledata.
  if (
    !map.getLayer('background') ||
    map.getPaintProperty('background', 'background-color') === background
  ) {
    return;
  }

  map.setPaintProperty('background', 'background-color', background);

  for (const id of map.getLayersOrder()) {
    const fill = graphiteFills.get(id);

    if (fill) {
      map.setPaintProperty(id, 'fill-color', fill);
    } else if (id === 'waterway') {
      map.setPaintProperty(id, 'line-color', '#4785a0');
    } else if (/^(road|bridge|tunnel)_.*_fill/.test(id)) {
      const major = /_(pri|mot|trunk)_/.test(id);
      map.setPaintProperty(id, 'line-color', major ? '#717175' : '#404045');
    }
  }
}

interface Props {
  getMapInsetLeft: () => number;
  mapResult?: MapResult;
  places: Place[];
  resultsStatus: 'pending' | 'error' | 'ready';
  selectedId: string | null;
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
      saveLastLocation(location);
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
        map.current.fitBounds(bounds, {maxZoom: 15, duration: 0});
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

function MapBounds({onBoundsChange}: Pick<Props, 'onBoundsChange'>) {
  const {current: map} = useMap();

  useLayoutEffect(() => {
    if (!map) {
      return;
    }

    const reportBounds = () => {
      const bounds = map.getBounds();

      onBoundsChange({
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
        south: bounds.getSouth(),
      });
    };

    reportBounds();
    const move = map.on('moveend', reportBounds);
    const resize = map.on('resize', reportBounds);

    return () => {
      move.unsubscribe();
      resize.unsubscribe();
    };
  }, [map, onBoundsChange]);

  return null;
}

function MapImages() {
  const {current: map} = useMap();

  useLayoutEffect(() => {
    if (map) {
      return registerMapImages(map.getMap());
    }
  }, [map]);

  return null;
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
      actions.className = styles.actions;
      const credits = document.createElement('div');
      credits.className = styles.credits;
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
          className={`maplibregl-user-location-dot ${styles.locationIcon}`}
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
      <details className={styles.attribution}>
        <summary aria-label="Map attribution" title="Map attribution">
          <Info size={18} />
        </summary>
        <div ref={mountCredits} />
      </details>
    </>,
    actions,
  );
}

function useMapView(map: RefObject<MapRef | null>, selectedId: string | null) {
  const [view, setView] = useQueryState(
    mapUrlKeys.camera,
    mapUrlParams.camera.withOptions({history: 'replace'}),
  );
  const [initialViewState] = useState(() => view ?? {...home, ...readLastLocation()});
  const lastView = useRef(view && mapUrlParams.camera.serialize(view));

  useEffect(() => {
    const key = view && mapUrlParams.camera.serialize(view);

    if (view && key !== lastView.current) {
      map.current?.jumpTo({center: [view.longitude, view.latitude], zoom: view.zoom});
    }

    lastView.current = key;
  }, [view, map]);

  function saveView(target: maplibregl.Map) {
    const {lat, lng} = target.getCenter().wrap();
    const next = {latitude: lat, longitude: lng, zoom: target.getZoom()};
    lastView.current = mapUrlParams.camera.serialize(next);
    void setView(next);
  }

  return {
    initialViewState,
    hasView: Boolean(view),
    saveView,
    initialPlace: view ? selectedId : null,
  };
}

function AreaLayers({mapResult}: Pick<Props, 'mapResult'>) {
  const overlay = mapResult?.overlay;
  const areas = useMemo(() => areaFeatures(overlay), [overlay]);
  return (
    <Source id="areas" type="geojson" data={areas}>
      <Layer
        id="area-fill"
        type="fill"
        filter={['has', 'fill']}
        paint={{
          'fill-color': ['get', 'fill'],
          'fill-opacity': ['get', 'opacity'],
          'fill-antialias': false,
        }}
      />
      <Layer
        id="area-hatch"
        type="fill"
        filter={['!=', ['get', 'hatch'], null]}
        paint={{'fill-pattern': ['get', 'hatch'], 'fill-opacity': 0.25}}
      />
      {[false, true].map(excluded => (
        <Layer
          key={String(excluded)}
          id={excluded ? 'area-exclusion' : 'area-outline'}
          type="line"
          filter={['==', 'excluded', excluded]}
          paint={{
            'line-color': ['get', 'outline'],
            'line-width': 2,
            'line-opacity': 0.9,
            'line-dasharray': excluded ? [1.5, 1.5] : [3, 2],
          }}
        />
      ))}
    </Source>
  );
}

export function MapView({
  places,
  mapResult,
  resultsStatus,
  selectedId,
  selected,
  target,
  getMapInsetLeft,
  onSelect,
  onBoundsChange,
  onUserLocationChange,
}: Props) {
  const map = useRef<MapRef>(null);
  const container = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const {initialViewState, hasView, saveView, initialPlace} = useMapView(map, selectedId);
  const [{fitResults, bounds}, setRequest] = useQueryStates(
    {fitResults: mapUrlParams.fitResults, bounds: mapUrlParams.bounds},
    {history: 'replace', urlKeys: mapUrlKeys},
  );
  const restoredPlace = useRef(initialPlace);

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
  const pinStyles = useMemo(
    () => pinStylesById(mapResult?.annotations ?? []),
    [mapResult?.annotations],
  );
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
          ...pinProperties(colorScheme, placeEmoji(place.tags), pinStyles.get(place.id)),
          selected: place.id === selectedId,
        },
      })),
    }),
    [pinStyles, colorScheme, places, selectedId],
  );
  const [error, setError] = useState('');
  const {locationError, userLocation, setFocusOnNextLocation} = useMapLocation(
    map,
    loaded,
    onUserLocationChange,
  );

  const selectedLatitude = selected?.coordinates.latitude;
  const selectedLongitude = selected?.coordinates.longitude;

  useEffect(() => {
    if (selectedId === restoredPlace.current) {
      return;
    }

    restoredPlace.current = null;

    if (
      !map.current ||
      selectedLongitude === undefined ||
      selectedLatitude === undefined
    ) {
      return;
    }

    map.current.flyTo({
      offset: [getMapInsetLeft() / 2, 0],
      center: [selectedLongitude, selectedLatitude],
      zoom: Math.max(map.current.getZoom(), 15),
      duration: 850,
    });
  }, [getMapInsetLeft, selectedId, selectedLatitude, selectedLongitude]);

  useEffect(() => {
    if (!map.current || !target) {
      return;
    }

    const {longitude, latitude} = target.place.coordinates;
    map.current.flyTo({
      offset: [getMapInsetLeft() / 2, 0],
      center: [longitude, latitude],
      zoom: Math.max(map.current.getZoom(), 15),
      duration: 850,
    });
  }, [getMapInsetLeft, target]);

  const fit = useCallback(() => {
    if (!map.current) {
      return;
    }

    const bounds = resultBounds(
      places,
      mapResult?.overlay?.geometry,
      map.current.getCenter().lng,
    );

    if (!bounds.isEmpty()) {
      const padding = {left: getMapInsetLeft() + 40, right: 40, top: 40, bottom: 40};
      map.current.fitBounds(bounds, {padding, maxZoom: 15, duration: 700});
    }
  }, [getMapInsetLeft, places, mapResult]);

  useEffect(() => {
    if (
      !loaded ||
      !map.current ||
      (!bounds && !fitResults) ||
      (!bounds && resultsStatus === 'pending')
    ) {
      return;
    }

    void setRequest(null);
    setFocusOnNextLocation(false);

    if (bounds) {
      map.current.fitBounds(bounds, {padding: 40, duration: 0});
    } else if (resultsStatus === 'ready') {
      fit();
    }
  }, [
    bounds,
    fitResults,
    loaded,
    resultsStatus,
    fit,
    setRequest,
    setFocusOnNextLocation,
  ]);

  return (
    <div ref={container} className={styles.container}>
      <Map
        ref={map}
        mapLib={maplibregl}
        initialViewState={initialViewState}
        style={{position: 'absolute', inset: 0}}
        mapStyle={`https://basemaps.cartocdn.com/gl/${theme.basemap}-gl-style/style.json`}
        onStyleData={theme.onStyleData}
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
        onLoad={() => {
          setFocusOnNextLocation(!fitResults && !bounds && !hasView && !selectedId);
          setLoaded(true);
        }}
        onMoveEnd={({target}) => saveView(target)}
        onError={() =>
          setError('The map could not load. Check your connection and WebGL support.')
        }
        onIdle={() => setError('')}
      >
        <MapBounds onBoundsChange={onBoundsChange} />
        <MapImages />
        <MapActions
          canFit={resultsStatus === 'ready' && hasFitTargets(places.length, mapResult)}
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
        <AreaLayers mapResult={mapResult} />
        {/* MapLibre waits for every glyph in a source tile before drawing its symbols. */}
        <Source id="place-names" type="geojson" data={data}>
          <Layer
            id="place-labels"
            type="symbol"
            layout={labelLayout}
            paint={{
              'text-color': theme.label,
              'text-opacity': ['get', 'opacity'],
              'text-halo-color': theme.halo,
              'text-halo-width': 1.5,
            }}
          />
        </Source>
        <Source id="places" type="geojson" data={data}>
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
            paint={{'icon-opacity': ['get', 'opacity']}}
            type="symbol"
            layout={{
              'icon-image': ['get', 'icon'],
              'icon-allow-overlap': true,
              'icon-ignore-placement': false,
              // The sprite includes space around the pin for its shadow.
              'icon-padding': 0,
              'symbol-sort-key': ['case', ['get', 'selected'], 2, ['get', 'scale']],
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
            className={styles.tooltip}
          >
            <div role="tooltip">
              <div className={styles.name}>{hoveredPlace.name}</div>
              {hoverTags.length > 0 && (
                <div className={styles.icons}>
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
        <div className={styles.error} role="alert">
          {error || locationError}
        </div>
      )}
    </div>
  );
}
