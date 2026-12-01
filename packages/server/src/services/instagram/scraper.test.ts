import {describe, expect, it, vi} from 'vitest';

import {readFile} from 'node:fs/promises';

import {parseInstagramPost, scrapeInstagramPost} from './scraper.ts';

/**
 * Read captured Instagram payloads used by the scraper tests.
 */
function fixture(kind: string) {
  return readFile(new URL(`./fixtures/instagram-${kind}.html`, import.meta.url), 'utf8');
}

describe('Instagram scraper', () => {
  it('extracts source identity and hovercard metadata from a captured post', async () => {
    const result = parseInstagramPost(await fixture('metadata'), 'Dcw6FFrISub');
    expect(result).toMatchObject({
      externalId: 'Dcw6FFrISub',
      username: 'vivecachow',
      postedAt: '2026-09-02T00:07:48.000Z',
      thumbnailUrl: expect.stringMatching(/^https:\/\//),
      caption: expect.stringContaining('Thai French FUSION'),
    });
  });
  it('extracts video URLs and caption from the captured post', async () => {
    const result = parseInstagramPost(await fixture('video'), 'DbqWSEoBpPD');
    expect(result).toMatchObject({
      caption: expect.stringContaining('field study coffee'),
    });
    expect(result.media).toEqual([
      {kind: 'video', url: expect.stringMatching(/^https:\/\//)},
    ]);
  });

  it('extracts carousel images in post order', async () => {
    const html = await fixture('carousel');
    const result = parseInstagramPost(html, 'DJS2jZXptzr');
    expect(result).toMatchObject({
      caption: expect.stringContaining('Tiffany and Rick Johnson'),
    });
    expect(result.media).toHaveLength(6);
    const allImagesUseHttps = result.media.every(
      item => item.kind === 'image' && item.url.startsWith('https://'),
    );

    expect(allImagesUseHttps).toBe(true);
    const positions = result.media.map(item => html.indexOf(item.url));
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  it('preserves mixed carousel order and selects video URLs instead of thumbnails', async () => {
    const result = parseInstagramPost(await fixture('mixed'), 'Db3f4NkHBiW');
    expect(result.media.map(item => item.kind)).toEqual([
      'video',
      'image',
      'image',
      'image',
      'image',
      'image',
      'image',
      'video',
      'image',
      'image',
      'image',
      'image',
      'image',
    ]);
    const allVideosUseMp4 = result.media
      .filter(item => item.kind === 'video')
      .every(item => new URL(item.url).pathname.endsWith('.mp4'));

    expect(allVideosUseMp4).toBe(true);
    expect(result).toMatchObject({
      caption: 'new york for design freaks!!!!!!!',
      location: 'Brooklyn, New York',
    });
  });

  it('uses the first carousel item as a thumbnail when the post has no cover', () => {
    const html =
      '<script type="application/json">{"code":"Carousel","carousel_media":[{"display_uri":"https://cdn.example/first.jpg"},{"display_uri":"https://cdn.example/second.jpg"}]}</script>';
    expect(parseInstagramPost(html, 'Carousel').thumbnailUrl).toBe(
      'https://cdn.example/first.jpg',
    );
  });

  it('normalizes a single image into the same post shape', () => {
    const post = parseInstagramPost(
      '<script type="application/json">{"code":"Photo","display_uri":"https://cdn.example/photo.jpg"}</script>',
      'Photo',
    );

    expect(post).toEqual({
      externalId: 'Photo',
      username: null,
      postedAt: null,
      thumbnailUrl: 'https://cdn.example/photo.jpg',
      caption: '',
      location: null,
      media: [{kind: 'image', url: 'https://cdn.example/photo.jpg'}],
    });
  });

  it('selects the requested post and tolerates unrelated script data', () => {
    const html = `
      <script type="application/json">invalid JSON</script>
      <script type="application/json">{"code":"Other","video_versions":[{"url":"https://cdn.example/other"}]}</script>
      <script type="application/json">{"nested":[{"code":"Target","caption":null,"location":{"name":"New York"},"video_versions":[{"url":"https://cdn.example/video"}]}]}</script>
    `;
    expect(parseInstagramPost(html, 'Target')).toEqual({
      media: [{kind: 'video', url: 'https://cdn.example/video'}],
      caption: '',
      location: 'New York',
      externalId: 'Target',
      username: null,
      postedAt: null,
      thumbnailUrl: null,
    });
  });

  it('rejects pages without the requested media', async () => {
    expect(() => parseInstagramPost('<html>Login required</html>', 'Missing')).toThrow(
      'missing from page',
    );
    const html = await fixture('video');
    expect(() => parseInstagramPost(html, 'Different')).toThrow('missing from page');
  });

  it.each(['p', 'reel', 'tv'])(
    'fetches a canonical post URL from a %s link',
    async path => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(await fixture('video')));
      const signal = new AbortController().signal;
      const result = await scrapeInstagramPost(
        `https://instagram.com/${path}/DbqWSEoBpPD/?igsh=tracking`,
        {fetch: fetcher, signal},
      );
      expect(fetcher).toHaveBeenCalledWith('https://www.instagram.com/p/DbqWSEoBpPD/', {
        headers: expect.objectContaining({'user-agent': expect.any(String)}),
        signal,
      });
      expect(result.media[0]?.kind).toBe('video');
    },
  );

  it.each([
    'https://example.com/p/Abc/',
    'https://instagram.com/profile/',
    'http://instagram.com/p/Abc/',
  ])('rejects invalid post URL %s before fetching', async url => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(scrapeInstagramPost(url, {fetch: fetcher})).rejects.toThrow(
      'Instagram post or reel URL',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('propagates HTTP failures', async () => {
    const rateLimitedScrape = scrapeInstagramPost('https://instagram.com/p/Abc/', {
      fetch: () => Promise.resolve(new Response('', {status: 429})),
    });

    await expect(rateLimitedScrape).rejects.toThrow('429');
  });

  it('propagates cancellation', async () => {
    const signal = AbortSignal.abort();
    const abortedScrape = scrapeInstagramPost('https://instagram.com/p/Abc/', {
      signal,
      fetch: (_url, options) => {
        options?.signal?.throwIfAborted();
        return Promise.resolve(new Response(''));
      },
    });

    await expect(abortedScrape).rejects.toMatchObject({name: 'AbortError'});
  });
});
