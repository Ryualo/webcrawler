/** robots.txt per RFC 9309: most specific agent group, longest matching rule. */
export interface Robots {
  allows(pathAndQuery: string): boolean;
  delayMs: number;
}

export const AGENT = 'spidar';

const toRegex = (p: string) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));

export function parseRobots(txt: string): Robots {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[]; delay: number }[] = [];
  let cur: (typeof groups)[0] | null = null, open = false;
  for (const line of txt.slice(0, 512_000).split(/\r?\n/)) {
    const m = line.replace(/#.*$/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2];
    if (key === 'user-agent') {
      if (!cur || !open) groups.push((cur = { agents: [], rules: [], delay: 0 }));
      cur.agents.push(val.toLowerCase());
      open = true;
    } else if (cur) {
      open = false;
      if (key === 'allow' || key === 'disallow') {
        if (val) cur.rules.push({ allow: key === 'allow', path: val });
      } else if (key === 'crawl-delay') cur.delay = Math.max(cur.delay, Number(val) || 0);
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && AGENT.startsWith(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const rules = use.flatMap((g) => g.rules).map((r) => ({ ...r, re: toRegex(r.path) }));
  return {
    allows(path) {
      if (path === '/robots.txt') return true;
      let best: (typeof rules)[0] | null = null;
      for (const r of rules) if (r.re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
      return best ? best.allow : true;
    },
    delayMs: Math.min(30_000, Math.max(0, ...use.map((g) => g.delay)) * 1000)
  };
}

export const ALLOW_ALL: Robots = { allows: () => true, delayMs: 0 };
export const DENY_ALL: Robots = { allows: () => false, delayMs: 0 };
