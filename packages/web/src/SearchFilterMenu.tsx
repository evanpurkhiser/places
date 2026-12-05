import {useContext, useMemo, useRef, useState} from 'react';

import {Button} from '@base-ui/react/button';
import {Popover} from '@base-ui/react/popover';
import {ChevronLeft, ChevronRight, Clock, ListFilter, Tag, X} from 'lucide-react';

import {CatalogTagsContext, type Place} from './catalog.ts';
import {appendFilter, appendTagFilter, countPlaceTags, sortSearchTags} from './query.ts';
import {useSearch} from './SearchContext.tsx';
import {TagPicker} from './TagPicker.tsx';

const openingTimes = [
  {label: 'Now', filter: 'open[@now]'},
  {label: 'In 10m', filter: 'open[in:10m]'},
  {label: 'In 30m', filter: 'open[in:30m]'},
  {label: 'In 1hr', filter: 'open[in:1h]'},
  {label: 'Today', filter: 'open[@today]'},
];

type Page = 'filters' | 'tag' | 'open';

function focusBack(button: HTMLButtonElement | null) {
  button?.focus();
}

export function SearchFilterMenu({
  visiblePlaces,
  allPlaces,
  onClear,
  zoomToResults,
  onZoomToResultsChange,
}: {
  visiblePlaces: Place[];
  allPlaces: ReadonlyMap<string, Place>;
  onClear: () => void;
  zoomToResults: boolean;
  onZoomToResultsChange: (value: boolean) => void;
}) {
  const {search, setSearch} = useSearch();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>('filters');
  const popup = useRef<HTMLDivElement>(null);
  const catalogTags = useContext(CatalogTagsContext);
  const totalTagCounts = useMemo(() => countPlaceTags(allPlaces.values()), [allPlaces]);
  const tags = useMemo(
    () => sortSearchTags(catalogTags, countPlaceTags(visiblePlaces), totalTagCounts),
    [catalogTags, visiblePlaces, totalTagCounts],
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={value => {
        if (value) {
          setPage('filters');
        }

        setOpen(value);
      }}
    >
      <Popover.Trigger className="search-filter-trigger" aria-label="Search filters">
        <ListFilter size={18} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="search-filter-positioner"
          align="end"
          sideOffset={6}
        >
          <Popover.Popup
            ref={popup}
            className="search-filter-popup"
            aria-label={
              page === 'filters' ? 'Search filters' : page === 'tag' ? 'Tag' : 'Open'
            }
          >
            {page === 'filters' ? (
              <>
                <Popover.Close
                  className="search-filter-row"
                  disabled={!search}
                  onClick={onClear}
                >
                  <X size={16} /> Clear filters
                </Popover.Close>
                <hr className="search-filter-divider" />
                <Button className="search-filter-row" onClick={() => setPage('tag')}>
                  <Tag size={16} /> Tag{' '}
                  <ChevronRight size={16} className="search-filter-chevron" />
                </Button>
                <Button className="search-filter-row" onClick={() => setPage('open')}>
                  <Clock size={16} /> Open{' '}
                  <ChevronRight size={16} className="search-filter-chevron" />
                </Button>
                <hr className="search-filter-divider" />
                <label className="search-filter-row search-filter-checkbox">
                  <input
                    type="checkbox"
                    checked={zoomToResults}
                    onChange={event => onZoomToResultsChange(event.target.checked)}
                  />
                  Zoom to results
                </label>
              </>
            ) : (
              <>
                <Button
                  ref={focusBack}
                  className="search-filter-row search-filter-back"
                  aria-label="Back to search filters"
                  onClick={() => {
                    popup.current?.focus();
                    setPage('filters');
                  }}
                >
                  <ChevronLeft size={16} />
                  {page === 'tag' ? 'Tag' : 'Open'}
                </Button>
                {page === 'tag' ? (
                  <TagPicker
                    inline
                    tags={tags}
                    onSelect={tag => {
                      setSearch(current => appendTagFilter(current, tag.name));
                      setOpen(false);
                    }}
                  />
                ) : (
                  openingTimes.map(({label, filter}) => (
                    <Popover.Close
                      key={filter}
                      className="search-filter-row"
                      onClick={() => setSearch(current => appendFilter(current, filter))}
                    >
                      {label}
                    </Popover.Close>
                  ))
                )}
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
