/** Line icons on a 24-unit grid. */
const P: Record<string, string> = {
  dashboard: 'M4 13h6V4H4zM14 20h6v-9h-6zM14 7h6V4h-6zM4 20h6v-3H4z',
  challenge: 'M8 20h8M9 20c0-4 1-6 1-9M15 20c0-4-1-6-1-9M8.5 11h7M12 3a3.5 3.5 0 0 1 2.5 6h-5A3.5 3.5 0 0 1 12 3z',
  coach: 'M3 9l9-4 9 4-9 4zM7 11.5V16c1.5 1.5 3 2 5 2s3.5-.5 5-2v-4.5M21 9v5',
  analysis: 'M4 20V4M4 20h16M7.5 15l4-5 3 3 5-7',
  training: 'M12 3a9 9 0 1 0 9 9M12 7.5A4.5 4.5 0 1 0 16.5 12M12 12l8-8M16.5 4.5V7.5h3',
  openings: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13',
  development: 'M4 18c4 0 5-3 7-6s4-6 9-6M15.5 5H20v4.5M4 21h16',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
  flip: 'M8 4v15M8 19l-3.5-3.5M8 19l3.5-3.5M16 20V5M16 5l-3.5 3.5M16 5l3.5 3.5',
  first: 'M7 5v14M18 6l-7 6 7 6', prev: 'M15 6l-7 6 7 6', next: 'M9 6l7 6-7 6', last: 'M17 5v14M6 6l7 6-7 6',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h4',
}
export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  )
}
