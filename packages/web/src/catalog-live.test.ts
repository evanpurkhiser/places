// @vitest-environment happy-dom
import {act, createElement} from 'react';

import type {CatalogSnapshot} from '@places/common/contract/catalog';
import {createCollection, localOnlyCollectionOptions} from '@tanstack/react-db';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';

import {usePlaceTagRows} from './catalog.ts';

it('publishes assignment edits, ignores sync metadata and recovers from invalid data', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const link: CatalogSnapshot['place_tags'][number] = {
    placeId: crypto.randomUUID(),
    tagId: crypto.randomUUID(),
    note: null,
  };
  const options = localOnlyCollectionOptions({
    initialData: [{...link, revision: 1}],
    getKey: row => row.tagId,
  });
  const source = createCollection(options);
  const root = createRoot(document.createElement('div'));
  const render = vi.fn();

  function Harness({enabled}: {enabled: boolean}) {
    const {rows} = usePlaceTagRows(enabled ? source : undefined);
    render(rows);
    return null;
  }

  try {
    await act(() => root.render(createElement(Harness, {enabled: false})));
    expect(render).toHaveBeenLastCalledWith([]);

    await act(() => root.render(createElement(Harness, {enabled: true})));
    expect(render).toHaveBeenLastCalledWith([link]);

    render.mockClear();
    await act(() => {
      source.update(link.tagId, row => {
        row.revision++;
      });
    });
    expect(render).not.toHaveBeenCalled();

    await act(() => {
      source.update(link.tagId, row => {
        row.note = 'Try this';
      });
    });
    expect(render).toHaveBeenLastCalledWith([{...link, note: 'Try this'}]);

    await act(() => {
      source.update(link.tagId, row => {
        row.placeId = 'invalid';
      });
    });
    expect(render).toHaveBeenLastCalledWith(null);

    await act(() => {
      source.delete(link.tagId);
    });
    expect(render).toHaveBeenLastCalledWith([]);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
