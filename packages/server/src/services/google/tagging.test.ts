import OpenAI from 'openai';
import {expect, it, vi} from 'vitest';

import {googleTaggingConfig} from '../../config/google.ts';

import {prepareGoogleTags} from './tagging.ts';

const namespaces = ['type', 'meal', 'imported', 'verify', 'rating'].map(name => ({
  name,
  id: name,
  description: null,
}));

const tags = [
  'type.cafe',
  'meal.lunch',
  'imported.needs-review',
  'verify.laptop-friendly',
  'rating.favorite',
].map(name => ({
  name,
  id: name,
  namespaceId: name.split('.')[0]!,
  description: null,
}));

const catalog = {tags, namespaces};

const config = googleTaggingConfig.parse({
  alwaysApplyTags: ['imported.needs-review'],
  excludedTags: ['verify.laptop-friendly'],
  excludedNamespaces: ['rating'],
  requiredNamespaces: ['type'],
  capture: {model: 'test', instructions: 'Prefer specific types.'},
});

function setup(predictions: string[]) {
  const response = {
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{type: 'output_text', text: JSON.stringify({tags: predictions})}],
      },
    ],
  };
  const fetch = vi.fn((_url: RequestInfo | URL, _options?: RequestInit) =>
    Promise.resolve(Response.json(response)),
  );
  const client = new OpenAI({apiKey: 'test', fetch});
  return {client, fetch};
}

it('sends complete Google details and restricts assignments to eligible catalog tags', async () => {
  const {client, fetch} = setup(['type.cafe', 'type.cafe', 'meal.lunch']);
  const metadata = {id: 'ChIJtest', reviews: [{text: 'Excellent lunch'}]};
  const {automatic, predict} = prepareGoogleTags(catalog, config);

  expect(automatic.map(tag => tag.name)).toEqual(['imported.needs-review']);
  expect(await predict(client, metadata)).toEqual(tags.slice(0, 2));

  const request = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
  expect(request).toMatchObject({
    model: 'test',
    store: false,
    input: JSON.stringify(metadata),
  });
  expect(request.instructions).toContain('Prefer specific types.');
  expect(request.text.format.schema.properties.tags.items.enum).toEqual([
    'type.cafe',
    'meal.lunch',
  ]);
});

it('abstains when the prediction lacks a required type', async () => {
  const {client} = setup(['meal.lunch']);
  expect(await prepareGoogleTags(catalog, config).predict(client, {})).toEqual([]);
});

it('rejects out-of-catalog model output', async () => {
  const {client} = setup(['type.cafe', 'rating.favorite']);
  await expect(prepareGoogleTags(catalog, config).predict(client, {})).rejects.toThrow();
});

it('requires configured automatic tags to exist', () => {
  expect(() => prepareGoogleTags({...catalog, tags: []}, config)).toThrow(
    'imported.needs-review',
  );
});

it.each([
  {requiredNamespaces: ['unknown'], missing: 'unknown'},
  {requiredNamespaces: ['type'], missing: 'type'},
])(
  'reports an unavailable required namespace ($missing) before prediction',
  ({requiredNamespaces, missing}) => {
    const rules = {...config, requiredNamespaces, excludedTags: ['type.cafe']};
    expect(() => prepareGoogleTags(catalog, rules)).toThrow(
      `Required Google Maps tag namespace has no assignable tags: ${missing}`,
    );
  },
);

it('accepts an empty prediction with a valid catalog', async () => {
  const {client} = setup([]);
  expect(await prepareGoogleTags(catalog, config).predict(client, {})).toEqual([]);
});
