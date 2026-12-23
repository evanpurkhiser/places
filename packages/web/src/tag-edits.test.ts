import {expect, it} from 'vitest';

import {applyTagEdits} from './tag-edits.ts';

const tag = {
  id: '1',
  name: 'coffee',
  archived: false,
  namespaceId: null,
  icon: null,
  description: null,
};

const add = {placeId: 'a', tag, assigned: true};
const remove = {...add, assigned: false};

it('shows edits in order while the catalog is behind', () => {
  expect(applyTagEdits([], [add])).toEqual([{...tag, note: null}]);
  expect(applyTagEdits([], [add, remove])).toEqual([]);
});

it('preserves the synced note when a removal fails', () => {
  const tags = [{...tag, note: 'Try the cortado'}];
  expect(applyTagEdits(tags, [remove])).toEqual([]);
  expect(applyTagEdits(tags, [])).toEqual([{...tag, note: 'Try the cortado'}]);
  expect(applyTagEdits(tags, [add])).toEqual(tags);
});
