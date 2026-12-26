import {createElement} from 'react';

import {renderToReadableStream} from 'react-dom/server';
import {expect, it} from 'vitest';

import {Note} from './Note.tsx';

it('links bare URLs in notes without trailing punctuation', async () => {
  const url = 'https://www.tokyoartbeat.com/venues/-/098E012E';
  const stream = await renderToReadableStream(
    createElement(Note, {children: `See ${url}.`}),
  );
  await stream.allReady;

  expect(await new Response(stream).text()).toContain(`<a href="${url}">${url}</a>.`);
});
