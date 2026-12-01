import {useEffect, useState} from 'react';

import {formatOpeningStatus, millisecondsPerMinute} from './opening-status.ts';

export function useOpenHours() {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer: number;

    function tick() {
      const instant = Date.now();
      setNow(instant);
      const untilNextMinute = millisecondsPerMinute - (instant % millisecondsPerMinute);
      timer = window.setTimeout(tick, untilNextMinute);
    }

    tick();
    return () => window.clearTimeout(timer);
  }, []);

  return (place: Parameters<typeof formatOpeningStatus>[0]) =>
    formatOpeningStatus(place, now);
}
