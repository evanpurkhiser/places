import {useEffect, useState} from 'react';

import {formatOpeningStatus} from './opening-status.ts';

const refreshIntervalMs = 60_000;

export function useOpenHours() {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer: number;

    function tick() {
      const instant = Date.now();
      setNow(instant);
      const untilNextMinute = refreshIntervalMs - (instant % refreshIntervalMs);
      timer = window.setTimeout(tick, untilNextMinute);
    }

    tick();
    return () => window.clearTimeout(timer);
  }, []);

  return (place: Parameters<typeof formatOpeningStatus>[0]) =>
    formatOpeningStatus(place, now);
}
