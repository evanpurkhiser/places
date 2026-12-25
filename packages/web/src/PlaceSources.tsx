import {useState} from 'react';

import {Popover} from '@base-ui/react/popover';
import {ArrowUpRight, Instagram} from 'lucide-react';

import type {Place} from './catalog.ts';
import links from './PlaceLinks.module.css';
import styles from './PlaceSources.module.css';
import {useCanHover} from './use-can-hover.ts';

function webUrl(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function Thumbnail({url}: {url: string}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return null;
  }

  return (
    <img
      className={styles.thumbnail}
      src={url}
      alt="Instagram preview"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

export function PlaceSources({place}: {place: Place}) {
  const canHover = useCanHover();
  const {sources} = place;

  if (!sources.length) {
    return null;
  }

  return (
    <Popover.Root modal={!canHover}>
      <Popover.Trigger
        className={links.action}
        openOnHover={canHover}
        delay={200}
        closeDelay={150}
        aria-label={`Instagram sources for ${place.name}`}
      >
        <Instagram size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.positioner}
          side="right"
          align="start"
          sideOffset={6}
        >
          <Popover.Popup className={styles.card}>
            <Popover.Title className={styles.cardTitle}>Instagram</Popover.Title>
            {sources.map(source => {
              const url =
                webUrl(source.url) ??
                (source.externalId
                  ? `https://www.instagram.com/p/${encodeURIComponent(source.externalId)}/`
                  : undefined);
              const thumbnail = webUrl(source.data?.thumbnailUrl);

              return (
                <article className={styles.entry} key={source.id}>
                  {thumbnail && <Thumbnail key={thumbnail} url={thumbnail} />}
                  <div className={styles.text}>
                    {source.data?.username && <strong>@{source.data.username}</strong>}
                    <p>{source.description || 'Saved from Instagram.'}</p>
                    {url && (
                      <a href={url} target="_blank" rel="noreferrer">
                        Open on Instagram <ArrowUpRight size={12} />
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
