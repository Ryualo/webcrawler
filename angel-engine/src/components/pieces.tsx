/** Angel's own piece set: flat Staunton silhouettes drawn on a 45-unit grid. */
import type { ReactNode } from 'react'

const FOOT = 'M11 39.5h23c.8 0 1.2-.6 1.1-1.3-.3-2.3-1.9-3.7-4.1-4.7H14c-2.2 1-3.8 2.4-4.1 4.7-.1.7.3 1.3 1.1 1.3z'
const SHAPE: Record<string, { body: ReactNode; detail?: ReactNode }> = {
  p: {
    body: (
      <>
        <path d="M18.3 20.5c-.5 5.5-2 9-5 13h18.4c-3-4-4.5-7.5-5-13z" />
        <path d="M16.2 18.2h12.6c1 0 1.5 1.1.8 1.8l-1.3 1.3H16.7L15.4 20c-.7-.7-.2-1.8.8-1.8z" />
        <circle cx="22.5" cy="12.8" r="5.6" />
      </>
    ),
  },
  n: {
    body: (
      <path d="M14.2 33.5c-.2-5.3 2.3-8.4 6.7-12.3-2.7.5-4.5 1.9-6.3 3.9-1.2 1.3-3.6 1.2-4.7-.3-.8-1.1-.7-2.4 0-3.7l4.7-8.3c.5-1.9 1.3-3.3 2.7-4.5l-.2-3.6c0-.8.9-1.2 1.5-.7l3.1 2.5C30.1 7 35 13.8 34.7 23.3c-.1 3.9-1.3 6.7-1.9 10.2z" />
    ),
    detail: (
      <>
        <circle cx="19" cy="13.8" r="1.2" className="ink" />
        <path d="M25.5 10.2c4 2.6 6 7.2 5.8 13" className="stroke" />
      </>
    ),
  },
  b: {
    body: (
      <>
        <path d="M18 27.5c-.4 2.3-1.5 4.3-3 6h15c-1.5-1.7-2.6-3.7-3-6z" />
        <path d="M22.5 8.2c4.4 3.3 7.3 7.6 7.3 11.9 0 3.2-1.5 5.4-3.3 6.9h-8c-1.8-1.5-3.3-3.7-3.3-6.9 0-4.3 2.9-8.6 7.3-11.9z" />
        <circle cx="22.5" cy="6.6" r="2.4" />
      </>
    ),
    detail: <path d="M26 13.2l-4.8 6.6M17.5 27.2h10" className="stroke" />,
  },
  r: {
    body: (
      <>
        <path d="M16.3 18.5l-1.5 15h15.4l-1.5-15z" />
        <path d="M11.8 8.5c0-.6.4-1 1-1h3.4c.6 0 1 .4 1 1v2.2h3V8.5c0-.6.4-1 1-1h2.6c.6 0 1 .4 1 1v2.2h3V8.5c0-.6.4-1 1-1h3.4c.6 0 1 .4 1 1v6.3c0 .7-.3 1.3-.8 1.7l-2.7 2.2H15.3l-2.7-2.2c-.5-.4-.8-1-.8-1.7z" />
      </>
    ),
    detail: <path d="M15.8 18.7h13.4" className="stroke" />,
  },
  q: {
    body: (
      <>
        <path d="M14.5 27.5l1.2 6h13.6l1.2-6z" />
        <path d="M8.6 13.4l5.7 14.6h16.4l5.7-14.6-7.4 6.3-1.6-10.2-4.9 9.3-4.9-9.3L16 19.7z" />
        <circle cx="7.9" cy="11.6" r="2.3" />
        <circle cx="17.2" cy="7.8" r="2.3" />
        <circle cx="27.8" cy="7.8" r="2.3" />
        <circle cx="37.1" cy="11.6" r="2.3" />
      </>
    ),
    detail: <path d="M14.8 28h15.4" className="stroke" />,
  },
  k: {
    body: (
      <>
        <path d="M21 3.5h3v2.8h2.9v2.9H24v4h-3v-4h-2.9V6.3H21z" />
        <path d="M22.5 12.2c2.6 0 4.3 1.6 4.3 3.9 1.2-1 2.7-1.5 4.3-1.5 3.5 0 5.9 2.4 5.9 5.6 0 4.6-4.7 6.8-6.3 13.3H14.3C12.7 27 8 24.8 8 20.2c0-3.2 2.4-5.6 5.9-5.6 1.6 0 3.1.5 4.3 1.5 0-2.3 1.7-3.9 4.3-3.9z" />
      </>
    ),
    detail: <path d="M22.5 17.5v10M14.5 28.3h16" className="stroke" />,
  },
}

export function Piece({ code, className = '' }: { code: string; className?: string }) {
  const white = code === code.toUpperCase()
  const s = SHAPE[code.toLowerCase()]
  return (
    <svg viewBox="0 0 45 45" className={`piece ${white ? 'pw' : 'pb'} ${className}`} aria-hidden="true">
      <path d={FOOT} />
      {s.body}
      <g className="detail">{s.detail}</g>
    </svg>
  )
}
