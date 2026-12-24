import { DEFAULT_APPEARANCES, isAppearance } from '../shared/characters';
import { isCode, normalizeCode } from '../shared/protocol';
import type { Env } from './env';
import { matchesFor } from './history/matches';
import { randomCode, sha256 } from './security/tokens';
import { cleanName } from './security/validate';

export { Room } from './rooms/room';
export { Limiter } from './security/limiter';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);

function originAllowed(request: Request, env: Env): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  if (origin === new URL(request.url).origin) return true;
  return (env.ALLOWED_ORIGINS ?? '').split(',').some((o) => o.trim() === origin);
}

async function body(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 4_096) throw new RangeError('too large');
  const v = text ? JSON.parse(text) : {};
  if (!v || typeof v !== 'object') throw new TypeError('not an object');
  return v;
}

const keyHash = (v: unknown) => sha256(typeof v === 'string' && v.length >= 16 && v.length <= 100 ? v : crypto.randomUUID());

async function api(request: Request, env: Env, path: string[]): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const allowed = (kind: 'create' | 'join' | 'read') => env.LIMITER.get(env.LIMITER.idFromName(ip)).hit(kind);
  const tooMany = () => error(429, 'rate_limited', 'Too many attempts. Wait a moment.');
  const method = request.method;

  if (path[0] === 'health') return json({ ok: true });

  if (path[0] === 'history' && method === 'GET') {
    if (!(await allowed('read'))) return tooMany();
    const key = request.headers.get('Authorization')?.replace(/^Player /, '');
    if (!key || !env.DB) return json({ available: !!env.DB, matches: [] });
    return json({ available: true, matches: await matchesFor(env.DB, await sha256(key)) });
  }

  if (path[0] !== 'rooms') return error(404, 'not_found', 'No such endpoint.');

  if (path.length === 1 && method === 'POST') {
    if (!(await allowed('create'))) return tooMany();
    const b = await body(request);
    const look = isAppearance(b.appearance) ? b.appearance : DEFAULT_APPEARANCES[0];
    const hash = await keyHash(b.playerKey);
    for (let i = 0; i < 8; i++) {
      const code = randomCode();
      const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).create(code, cleanName(b.name), look, hash);
      if (r) return json(r, 201);
    }
    return error(503, 'busy', 'No chamber is free. Try again.');
  }

  const code = normalizeCode(path[1] ?? '');
  if (!isCode(code)) return error(400, 'bad_code', 'Room codes are six letters and numbers.');
  const room = env.ROOMS.get(env.ROOMS.idFromName(code));

  if (path[2] === 'join' && method === 'POST') {
    if (!(await allowed('join'))) return tooMany();
    const b = await body(request);
    const r = await room.join(cleanName(b.name), isAppearance(b.appearance) ? b.appearance : DEFAULT_APPEARANCES[1], await keyHash(b.playerKey));
    if (r === 'missing') return error(404, 'missing', 'There is no chamber with that code.');
    if (r === 'full') return error(409, 'full', 'Both chairs are taken.');
    return json(r);
  }
  if (path[2] === 'ws') return room.fetch(request);
  if (path.length === 2 && method === 'GET') {
    if (!(await allowed('read'))) return tooMany();
    return json(await room.status(request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null));
  }
  return error(404, 'not_found', 'No such endpoint.');
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : error(404, 'not_found', 'Not found.');
    if (!originAllowed(request, env)) return error(403, 'origin', 'This origin may not use this server.');
    const origin = request.headers.get('Origin');
    const cors = origin && origin !== url.origin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
      : null;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors ?? {} });
    let res: Response;
    try {
      res = await api(request, env, url.pathname.slice(5).split('/').filter(Boolean));
    } catch (e) {
      if (e instanceof SyntaxError || e instanceof TypeError || e instanceof RangeError) res = error(400, 'bad_request', 'The request could not be read.');
      else {
        console.error(e);
        res = error(500, 'internal', 'Something failed behind the wall.');
      }
    }
    if (!cors || res.status === 101) return res;
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
} satisfies ExportedHandler<Env>;
