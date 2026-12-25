/** Hash routing, so the build works from any static path. */
import { useSyncExternalStore } from 'react'

export type Page = 'dashboard' | 'challenge' | 'coach' | 'analysis' | 'training' | 'openings' | 'development' | 'settings'
/** Page, name, and a shorter name where eight items share a phone's width. */
export const PAGES: [Page, string, string?][] = [
  ['dashboard', 'Dashboard', 'Home'], ['challenge', 'Challenge', 'Play'], ['coach', 'Coach'], ['analysis', 'Analysis'],
  ['training', 'Training'], ['openings', 'Openings'], ['development', 'Development', 'Progress'], ['settings', 'Settings'],
]
const sub = (f: () => void) => {
  addEventListener('hashchange', f)
  return () => removeEventListener('hashchange', f)
}
export function useRoute(): { page: Page; arg: string } {
  const h = useSyncExternalStore(sub, () => location.hash)
  const [p, ...rest] = h.replace(/^#\/?/, '').split('/')
  const page = PAGES.some(([k]) => k === p) ? (p as Page) : 'dashboard'
  return { page, arg: decodeURIComponent(rest.join('/')) }
}
export const href = (p: Page, arg = '') => `#/${p}${arg ? `/${encodeURIComponent(arg)}` : ''}`
export const go = (p: Page, arg = '') => (location.hash = href(p, arg))
