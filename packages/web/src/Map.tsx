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
import {transitGridSize, transitZoom} from '@places/common/transit';
import {Info, Maximize, TrainFront} from 'lucide-react';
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
import {styleButter, styleGraphite} from './map-basemap.ts';
import {
  focusedPinOffset,
  labelLayout,
  pinProperties,
  registerMapImages,
} from './map-symbols.ts';
import styles from './Map.module.css';
import {placeEmoji} from './place-icon.ts';
import type {PlaceStyles} from './place-styles.ts';
import {hasFitTargets, resultBounds, type Bounds} from './query.ts';
import {useCanHover} from './use-can-hover.ts';
import {useColorScheme} from './use-color-scheme.ts';

maplibregl.setWorkerUrl(workerUrl);

const home = {longitude: -74.002, latitude: 40.726, zoom: 13.2};
const locationOptions = {enableHighAccuracy: true};

const mapThemes = {
  light: {
    onStyleData: styleButter,
    basemap: 'voyager',
    label: '#111111',
    halo: '#ffffff',
  },
  dark: {
    onStyleData: styleGraphite,
    basemap: 'dark-matter',
    label: '#ecedee',
    halo: '#17181a',
  },
};

interface Props {
  getMapInsetLeft: () => number;
  mapResult?: MapResult;
  placeStyles: PlaceStyles;
  places: Place[];
  resultsStatus: 'pending' | 'error' | 'ready';
  selectedId: string | null;
  selected: Place | null;
  target: {place: Place; request: number} | null;
  onSelect: (place: Place) => void;
  onDeselect: () => void;
  onBoundsChange: (bounds: Bounds) => void;
  onUserLocationChange: (location: Point, accuracy: number) => void;
}

function transitTileUrl(x: string | number, y: string | number) {
  return `${window.location.origin}/api/layers/transit/${x}/${y}`;
}

function prefetchTransitTile({longitude, latitude}: Point) {
  const {x, y} = maplibregl.MercatorCoordinate.fromLngLat([longitude, latitude]);
  const index = (value: number) =>
    Math.max(0, Math.min(transitGridSize - 1, Math.floor(value * transitGridSize)));

  void fetch(transitTileUrl(index(x), index(y))).catch(() => {
    // The overlay can request the tile again when it becomes visible.
  });
}

function useMapLocation(
  map: RefObject<MapRef | null>,
  loaded: boolean,
  onUserLocationChange: Props['onUserLocationChange'],
) {
  const prefetchedTransit = useRef(false);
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

      if (!prefetchedTransit.current) {
        prefetchedTransit.current = true;
        prefetchTransitTile(location);
      }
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
  transit,
  onToggleTransit,
  canFit,
  onFit,
  onLocate,
  canLocate,
}: {
  transit: boolean;
  onToggleTransit: () => void;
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
      <Button
        title="Transit"
        aria-label="Transit"
        aria-pressed={transit}
        onClick={onToggleTransit}
      >
        <TrainFront size={18} />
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

function useMapView(map: RefObject<MapRef | null>) {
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

function TransitLayers({
  visible,
  theme,
}: {
  visible: boolean;
  theme: (typeof mapThemes)[keyof typeof mapThemes];
}) {
  const visibility = visible ? 'visible' : 'none';
  const stations = [
    '==',
    ['get', 'kind'],
    'station',
  ] satisfies maplibregl.FilterSpecification;

  return (
    <>
      <Layer
        id="transit-rail"
        source="protomaps"
        source-layer="roads"
        type="line"
        filter={['==', ['get', 'kind'], 'rail']}
        layout={{visibility, 'line-cap': 'round', 'line-join': 'round'}}
        paint={{
          'line-color': '#87919a',
          'line-opacity': 0.4,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 3],
        }}
      />
      <Source
        id="transit-routes"
        type="vector"
        tiles={[transitTileUrl('{x}', '{y}')]}
        minzoom={transitZoom}
        maxzoom={transitZoom}
      >
        <Layer
          id="transit-colors"
          beforeId="transit-stations"
          type="line"
          source-layer="routes"
          layout={{visibility, 'line-cap': 'round', 'line-join': 'round'}}
          paint={{
            'line-color': ['to-color', ['get', 'colour'], '#87919a'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.25, 16, 2.5],
          }}
        />
      </Source>
      <Layer
        id="transit-stations"
        source="protomaps"
        source-layer="pois"
        type="circle"
        filter={stations}
        layout={{visibility}}
        paint={{
          'circle-color': '#fff',
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2, 15, 4],
          'circle-stroke-color': theme.label,
          'circle-stroke-width': 2,
        }}
      />
      <Layer
        id="transit-labels"
        source="protomaps"
        source-layer="pois"
        type="symbol"
        filter={stations}
        layout={{
          visibility,
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': labelLayout?.['text-font'],
          'text-size': 12,
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 0.7,
        }}
        paint={{
          'text-color': theme.label,
          'text-halo-color': theme.halo,
          'text-halo-width': 1.5,
        }}
      />
    </>
  );
}

export function MapView({
  places,
  mapResult,
  placeStyles,
  resultsStatus,
  selectedId,
  selected,
  target,
  getMapInsetLeft,
  onSelect,
  onDeselect,
  onBoundsChange,
  onUserLocationChange,
}: Props) {
  const map = useRef<MapRef>(null);
  const container = useRef<HTMLDivElement>(null);
  const [transit, setTransit] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const {initialViewState, hasView, saveView} = useMapView(map);
  const [{fitResults, bounds}, setRequest] = useQueryStates(
    {fitResults: mapUrlParams.fitResults, bounds: mapUrlParams.bounds},
    {history: 'replace', urlKeys: mapUrlKeys},
  );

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
          ...pinProperties(
            colorScheme,
            placeEmoji(place.tags),
            placeStyles.get(place.id),
            place.id === selectedId,
          ),
        },
      })),
    }),
    [placeStyles, colorScheme, places, selectedId],
  );
  const [error, setError] = useState('');
  const {locationError, userLocation, setFocusOnNextLocation} = useMapLocation(
    map,
    loaded,
    onUserLocationChange,
  );

  const focusPlace = useCallback(
    ({coordinates: {longitude, latitude}}: Place) => {
      map.current?.flyTo({
        offset: [getMapInsetLeft() / 2, 0],
        center: [longitude, latitude],
        zoom: Math.max(map.current.getZoom(), 15),
        duration: 850,
      });
    },
    [getMapInsetLeft],
  );

  const pendingPlaceId = useRef(
    [hasView, bounds, fitResults].some(Boolean) ? null : selectedId,
  );

  useEffect(() => {
    if (pendingPlaceId.current !== selectedId) {
      pendingPlaceId.current = null;
      return;
    }

    if (!loaded || !pendingPlaceId.current || !selected) {
      return;
    }

    pendingPlaceId.current = null;
    focusPlace(selected);
  }, [focusPlace, loaded, selected, selectedId]);

  useEffect(() => {
    if (target) {
      focusPlace(target.place);
    }
  }, [focusPlace, target]);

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

          if (id === undefined) {
            if (selectedId) {
              onDeselect();
            }

            return;
          }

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
        onError={event => {
          if ('sourceId' in event && event.sourceId === 'transit-routes') {
            setError('Some transit routes could not load.');
            return;
          }

          setError('The map could not load. Check your connection and WebGL support.');
        }}
        onIdle={() => setError('')}
      >
        <MapBounds onBoundsChange={onBoundsChange} />
        <MapImages />
        <MapActions
          transit={transit}
          onToggleTransit={() => setTransit(value => !value)}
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
        <TransitLayers visible={transit} theme={theme} />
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
          {/* Icons are placed first so every pin reserves space before labels are placed. */}
          <Layer
            id="place-icons"
            paint={{'icon-opacity': ['get', 'opacity']}}
            type="symbol"
            layout={{
              'icon-image': ['get', 'icon'],
              'icon-offset': [
                'case',
                ['get', 'focused'],
                ['literal', [0, focusedPinOffset]],
                ['literal', [0, 0]],
              ],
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
