import {describe, expect, it} from 'vitest';

import type {CatalogTag} from '@places/common/contract/catalog';

import {placeEmoji} from './place-icon.ts';

function tag(name: string, emoji: string | null): CatalogTag {
  return {
    archived: false,
    namespaceId: null,
    id: name,
    name,
    icon: emoji ? {emoji} : null,
    description: null,
  };
}

describe('place marker emoji', () => {
  it('prefers a type icon over other tag icons', () => {
    expect(placeEmoji([tag('rating.favorite', '⭐'), tag('type.cafe', '☕')])).toBe('☕');
  });

  it('chooses a stable icon regardless of tag order', () => {
    const tags = [tag('type.restaurant', '🍽️'), tag('type.cafe', '☕')];
    expect(placeEmoji(tags)).toBe('☕');
    expect(placeEmoji(tags.toReversed())).toBe('☕');
  });

  it('falls back to another tag with an icon', () => {
    expect(placeEmoji([tag('type.cafe', null), tag('rating.favorite', '⭐')])).toBe('⭐');
  });

  it('leaves untagged places and tags without icons to the generic pin', () => {
    expect(placeEmoji([])).toBeUndefined();
    expect(placeEmoji([tag('type.cafe', null)])).toBeUndefined();
    expect(placeEmoji()).toBeUndefined();
  });
});
