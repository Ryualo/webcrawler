import type { JoinResult } from '../../shared/protocol';

/**
 * The reconnection token. sessionStorage survives a refresh and is private to the tab, so two
 * tabs can be two players. localStorage keeps the last seat so a closed tab can be offered back.
 */
const KEY = 'last-chamber.session';
const read = (s: () => Storage): JoinResult | null => {
  try {
    const v = JSON.parse(s().getItem(KEY) ?? 'null');
    return v && typeof v.code === 'string' && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
};
export const tabSession = () => read(() => sessionStorage);
export const lastSession = () => read(() => localStorage);
export function saveSession(s: JoinResult) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
}
export function clearSession() {
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
  } catch {}
}
