const TRACKING = /^(utm_.+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|ref_src|_ga|yclid)$/i;
const BINARY = /\.(?:jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|zip|gz|tar|7z|rar|exe|dmg|pkg|mp[34]|m4a|mov|avi|webm|woff2?|ttf|eot|pdf|docx?|xlsx?|pptx?)$/i;
const ACTIONS = /\/(?:log-?in|sign-?in|sign-?up|log-?out|register|account|cart|checkout|subscribe|share|wp-admin)(?:\/|$|\?)/i;

/** One spelling per page, so the same page is never fetched twice. */
export function canonical(raw: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  u.hostname = u.hostname.toLowerCase().replace(/\.$/, '');
  if (u.pathname !== '/') u.pathname = u.pathname.replace(/\/(?:index\.(?:html?|php))?$/i, '') || '/';
  return u.toString().replace(/\?$/, '');
}

export const crawlable = (url: string) => {
  const u = new URL(url);
  return !BINARY.test(u.pathname) && !ACTIONS.test(u.pathname) && url.length < 600;
};

/** Discovered links must never point a crawl at the reader's own network. */
export function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa') || !/[.:]/.test(h)) return true;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  return h.includes(':') && (h === '::' || h === '::1' || /^f[cde]/.test(h) || h.startsWith('::ffff:'));
}

export const inDomain = (host: string, domain: string) => {
  const d = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  const h = host.replace(/^www\./, '');
  return Boolean(d) && (h === d || h.endsWith('.' + d));
};
