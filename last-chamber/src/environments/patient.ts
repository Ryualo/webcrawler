import type { Loader } from 'three';

const done = new WeakSet<Loader>();

/**
 * Makes a loader keep trying instead of failing. Phones drop off the network for a moment all
 * the time, and a rejected asset would otherwise stay rejected for the rest of the session.
 */
export function patient(loader: Loader) {
  if (done.has(loader)) return;
  done.add(loader);
  const l = loader as unknown as { load: (url: string, ok: (r: unknown) => void, progress?: unknown, fail?: (e: unknown) => void) => unknown };
  const load = l.load.bind(loader);
  l.load = (url, ok, progress, fail) => {
    let tries = 0;
    const attempt = (): unknown =>
      load(url, ok, progress, (e) => {
        // Around five minutes in total, waking early if the network returns.
        if (++tries > 40) return fail?.(e);
        const again = () => {
          clearTimeout(t);
          window.removeEventListener('online', again);
          attempt();
        };
        const t = setTimeout(again, Math.min(8_000, 500 * 1.6 ** tries));
        window.addEventListener('online', again);
      });
    return attempt();
  };
}
