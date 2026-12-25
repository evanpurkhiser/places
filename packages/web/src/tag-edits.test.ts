import type {CatalogSnapshot} from '@places/common/contract/catalog';
import type {ElectricCollectionUtils} from '@tanstack/electric-db-collection';
import {createCollection} from '@tanstack/react-db';
import {expect, it, vi} from 'vitest';

import {runCatalogMutation} from './catalog-mutation.ts';
import {rpc} from './rpc.ts';
import {editTag} from './tag-edits.ts';

vi.mock('./rpc.ts', () => ({
  rpc: {places: {tag: {call: vi.fn()}, untag: {call: vi.fn()}}},
}));

type Row = CatalogSnapshot['place_tags'][number];
const row = {placeId: 'a', tagId: 'b', note: 'Try the cortado'};

function collection(initial: Row[]) {
  return createCollection<Row, string | number, ElectricCollectionUtils<Row>>({
    getKey: item => `${item.placeId}:${item.tagId}`,
    utils: {awaitTxId: vi.fn(), awaitMatch: vi.fn()},
    startSync: true,
    sync: {
      sync({begin, write, commit, markReady}) {
        begin();

        for (const value of initial) {
          write({type: 'insert', value});
        }

        commit();
        markReady();
      },
    },
  });
}

it('keeps an added tag visible until Electric acknowledges its transaction', async () => {
  const tags = collection([]);
  const sync = Promise.withResolvers<boolean>();
  vi.mocked(tags.utils.awaitTxId).mockReturnValue(sync.promise);
  vi.mocked(rpc.places.tag.call).mockResolvedValue({
    ...row,
    createdAt: new Date(),
    txid: 42,
  });

  const pending = runCatalogMutation(tags, editTag, {...row, assigned: true});
  await vi.waitFor(() => expect(tags.utils.awaitTxId).toHaveBeenCalledWith(42));
  expect(tags.get('a:b')).toMatchObject({...row, note: null});
  sync.resolve(true);
  await expect(pending).resolves.toBe('synced');
});

it('restores the tag and its note when removal fails', async () => {
  const tags = collection([row]);
  vi.mocked(rpc.places.untag.call).mockRejectedValue(new Error('Save failed'));

  const pending = runCatalogMutation(tags, editTag, {...row, assigned: false});
  expect(tags.has('a:b')).toBe(false);
  await expect(pending).rejects.toThrow('Save failed');
  expect(tags.get('a:b')).toMatchObject(row);
});

it('reports a committed removal as saved when Electric times out', async () => {
  const tags = collection([row]);
  vi.mocked(rpc.places.untag.call).mockResolvedValue({...row, removed: true, txid: 42});
  vi.mocked(tags.utils.awaitTxId).mockRejectedValue(new Error('Sync timeout'));

  await expect(
    runCatalogMutation(tags, editTag, {...row, assigned: false}),
  ).resolves.toBe('sync-delayed');
});
