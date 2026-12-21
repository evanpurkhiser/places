import {parseQuery, SearchError} from '@places/common/search';
import {expect, it} from 'vitest';

import {MapPlan, validateStyles} from './styles.ts';

it.each([
  'color:bogus',
  'icon:abc',
  'opacity:1.1',
  'size:huge',
  'size:large,size:small',
  'unknown:x',
  'outline:blue',
])('rejects %s', attribute => {
  expect(() => validateStyles(parseQuery(`name[a]{${attribute}}`))).toThrow(SearchError);
});

it('decodes pin attributes', () => {
  const plan = new MapPlan();
  validateStyles(
    parseQuery('name[a]{color:#ff0088, icon:☕, size:small, opacity:0}'),
    plan,
  );

  expect([...plan.styles.values()]).toEqual([
    {pin: {color: '#ff0088', icon: '☕', size: 'small', opacity: 0}},
  ]);
});

it('separates pin and area attributes on the same group', () => {
  const plan = new MapPlan();
  const query = parseQuery(
    '(location[radius(@ref,1mi)] name[a]){overlay:false,opacity:0,color:red,fill:blue}',
  );
  validateStyles(query, plan);

  expect([...plan.styles.values()]).toEqual([
    {
      pin: {opacity: 0, color: 'red'},
      area: {overlay: false, fill: 'blue'},
    },
  ]);
});
