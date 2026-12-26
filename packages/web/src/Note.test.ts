import {createElement} from 'react';

import {renderToReadableStream} from 'react-dom/server';
import {expect, it} from 'vitest';

import {Note} from './Note.tsx';

async function renderNote(children: string) {
  const stream = await renderToReadableStream(createElement(Note, null, children));
  await stream.allReady;

  return new Response(stream).text();
}

it('links bare URLs in notes without trailing punctuation', async () => {
  const url = 'https://www.tokyoartbeat.com/venues/-/098E012E';
  const html = await renderNote(`See ${url}.`);

  expect(html).toContain(`<a href="${url}">${url}</a>.`);
});

it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])(
  'renders %s alerts with an icon and Markdown content',
  async name => {
    const html = await renderNote(
      `> [!${name}]\n> **Book ahead**\n>\n> See [hours](/hours).`,
    );

    expect(html).toContain(`data-alert="${name}"`);
    expect(html).toContain(`</svg>${name}</strong>`);
    expect(html).toContain('<p><strong>Book ahead</strong></p>');
    expect(html).toContain('<p>See <a href="/hours">hours</a>.</p>');
  },
);

it.each(['[!NOTE] inline', '[!OTHER]', 'An ordinary quote'])(
  'preserves quoted text %s',
  async text => {
    expect(await renderNote(`> ${text}`)).toContain(`<p>${text}</p>`);
  },
);
