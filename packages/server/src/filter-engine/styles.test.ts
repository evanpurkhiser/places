import {expect, it} from 'vitest';

import {placeFilterEngine} from './index.ts';

it('decodes place attributes during query preparation', () => {
  const prepared = placeFilterEngine.prepare(
    'name[a]{color:#ff0088, icon:☕, variant:normal, opacity:.5}',
  );

  expect([...prepared.attributes.values()]).toEqual([
    {color: '#ff0088', icon: '☕', variant: 'normal', opacity: 0.5},
  ]);
});
