import {useEffect, useState} from 'react';

import {formatOpeningStatus} from './opening-status.ts';

export function useOpenHours() {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer: number;

    function tick() {
      const instant = Date.now();
      setNow(instant);
      timer = window.setTimeout(tick, 60_000 - (instant % 60_000));
    }

    tick();
    return () => window.clearTimeout(timer);
  }, []);

  return (place: Parameters<typeof formatOpeningStatus>[0]) =>
    formatOpeningStatus(place, now);
}
