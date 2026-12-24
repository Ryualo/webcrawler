import { useEffect, useState } from 'react';
import { serverNow } from '../networking/clock';

/** Server time, re-read every `ms`. */
export function useNow(ms = 250) {
  const [now, set] = useState(serverNow);
  useEffect(() => {
    set(serverNow());
    const id = setInterval(() => set(serverNow()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
