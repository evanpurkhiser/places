import {createContext, useContext, useMemo, useState, type ReactNode} from 'react';

import {useQueryState} from 'nuqs';

import {mapUrlKeys, mapUrlParams} from '@places/common/map-url';

import {appendTagFilter} from './query.ts';

function useSearchState(onTagAdded: () => void) {
  const [appliedSearch, setQuerySearch] = useQueryState(
    mapUrlKeys.query,
    mapUrlParams.query.withOptions({history: 'push'}),
  );
  const [search, setSearch] = useState(appliedSearch);
  const [previousAppliedSearch, setPreviousAppliedSearch] = useState(appliedSearch);

  if (appliedSearch !== previousAppliedSearch) {
    setPreviousAppliedSearch(appliedSearch);
    setSearch(appliedSearch);
  }

  return useMemo(
    () => ({
      search,
      setSearch,
      appliedSearch,
      applySearch(value: string) {
        void setQuerySearch(value);
      },
      addTag(name: string) {
        setSearch(current => appendTagFilter(current, name));
        onTagAdded();
      },
    }),
    [search, appliedSearch, setQuerySearch, onTagAdded],
  );
}

const SearchContext = createContext<ReturnType<typeof useSearchState> | null>(null);

export function SearchProvider({
  children,
  onTagAdded,
}: {
  children: ReactNode;
  onTagAdded: () => void;
}) {
  const value = useSearchState(onTagAdded);
  return <SearchContext value={value}>{children}</SearchContext>;
}

export function useSearch() {
  const context = useContext(SearchContext);

  if (!context) {
    throw new Error('useSearch requires a SearchProvider');
  }

  return context;
}
