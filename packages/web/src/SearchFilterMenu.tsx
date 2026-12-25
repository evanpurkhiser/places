import {useContext, useMemo, useRef, useState} from 'react';

import {Button} from '@base-ui/react/button';
import {Popover} from '@base-ui/react/popover';
import {ChevronLeft, ChevronRight, Clock, ListFilter, Tag, X} from 'lucide-react';

import {CatalogContext} from './catalog.ts';
import {appendFilter, appendTagFilter} from './query.ts';
import {useResults} from './ResultsContext.tsx';
import {useSearch} from './SearchContext.tsx';
import styles from './SearchFilterMenu.module.css';
import {countPlaceTags, sortTagsByUsage} from './tag-ranking.ts';
import {TagPicker} from './TagPicker.tsx';
import {useCanHover} from './use-can-hover.ts';

const openingTimes = [
  {label: 'Now', filter: 'open[@now]'},
  {label: 'In 10m', filter: 'open[in:10m]'},
  {label: 'In 30m', filter: 'open[in:30m]'},
  {label: 'In 1hr', filter: 'open[in:1h]'},
];

type Page = 'filters' | 'tag' | 'open';

function focusBack(button: HTMLButtonElement | null) {
  button?.focus();
}

export function SearchFilterMenu({onClear}: {onClear: () => void}) {
  const {visiblePlaces} = useResults();
  const {search, setSearch} = useSearch();
  const canHover = useCanHover();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>('filters');
  const popup = useRef<HTMLDivElement>(null);
  const {tags: catalogTags, tagCounts} = useContext(CatalogContext);
  const tags = useMemo(
    () => sortTagsByUsage(catalogTags, countPlaceTags(visiblePlaces), tagCounts),
    [catalogTags, visiblePlaces, tagCounts],
  );

  return (
    <Popover.Root
      modal={!canHover}
      open={open}
      onOpenChange={value => {
        if (value) {
          setPage('filters');
        }

        setOpen(value);
      }}
    >
      <Popover.Trigger className={styles.trigger} aria-label="Search filters">
        <ListFilter size={18} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} align="end" sideOffset={6}>
          <Popover.Popup
            ref={popup}
            className={styles.popup}
            aria-label={
              page === 'filters' ? 'Search filters' : page === 'tag' ? 'Tag' : 'Open'
            }
          >
            {page === 'filters' ? (
              <>
                <Popover.Close
                  className={styles.row}
                  disabled={!search}
                  onClick={onClear}
                >
                  <X size={16} /> Clear filters
                </Popover.Close>
                <hr className={styles.divider} />
                <Button className={styles.row} onClick={() => setPage('tag')}>
                  <Tag size={16} /> Tag{' '}
                  <ChevronRight size={16} className={styles.chevron} />
                </Button>
                <Button className={styles.row} onClick={() => setPage('open')}>
                  <Clock size={16} /> Open{' '}
                  <ChevronRight size={16} className={styles.chevron} />
                </Button>
              </>
            ) : (
              <>
                <Button
                  ref={focusBack}
                  className={`${styles.row} ${styles.back}`}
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
                      className={styles.row}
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
