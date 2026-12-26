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

    expect(html).toContain('<aside ');
    expect(html).toContain(`markdown-alert-${name.toLowerCase()}`);
    expect(html).toContain(`</svg>${name}</p>`);
    expect(html).toContain('<p><strong>Book ahead</strong></p>');
    expect(html).toContain('<p>See <a href="/hours">hours</a>.</p>');
  },
);

it('keeps text on the alert marker line', async () => {
  expect(await renderNote('> [!NOTE] Book ahead')).toContain('<p>Book ahead</p>');
});

it.each(['A [!NOTE] in the middle', '[!OTHER]', 'An ordinary quote'])(
  'preserves quoted text %s',
  async text => {
    const html = await renderNote(`> ${text}`);

    expect(html).toContain('<blockquote>');
    expect(html).toContain(`<p>${text}</p>`);
  },
);
