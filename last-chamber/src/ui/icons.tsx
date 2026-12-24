const P = {
  close: 'M6 6l12 12M18 6L6 18',
  mic: 'M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
  micOff: 'M9 9v2.5a3 3 0 0 0 5 2.2M15 10V6.5a3 3 0 0 0-5.8-1M5.5 11.5a6.5 6.5 0 0 0 10.4 5.2M18.5 11.5c0 .9-.2 1.7-.5 2.5M12 18v3M4 4l16 16',
  chat: 'M4 5h16v11H10l-4 4v-4H4z',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
  sound: 'M4 9.5h3.5L12 5.5v13l-4.500-4H4zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
  soundOff: 'M4 9.500h3.500L12 5.500v13l-4.500-4H4zM16 9.500l5 5M21 9.500l-5 5',
  leave: 'M13 4H5v16h8M10 12h10M16.500 8.500L20 12l-3.500 3.500',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  send: 'M4 12h15M13 6l6 6-6 6',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  share: 'M12 15V4M8 7.500L12 3.500l4 4M5 12v8h14v-8',
  back: 'M19 12H5M11 6l-6 6 6 6',
} as const;
export type IconName = keyof typeof P;
export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden className="flex-none">
    <path d={P[name]} />
  </svg>
);

/** A candle, lit or burned out. */
export const CandlePip = ({ lit }: { lit: boolean }) => (
  <svg width="13" height="26" viewBox="0 0 13 26" aria-hidden className="flex-none">
    <rect x="3" y={lit ? 11 : 16} width="7" height={lit ? 14 : 9} fill={lit ? '#d9d0b4' : '#55534a'} />
    {lit ? <path d="M6.500 1c2.600 3.200 3.200 4.500 3.200 6a3.200 3.200 0 0 1-6.400 0c0-1.500.6-2.800 3.200-6z" fill="#e0a458" /> : <path d="M6.500 16v-3" stroke="#77746a" strokeWidth="1.4" />}
  </svg>
);
/** Nerve: an iron coin. */
export const NervePip = ({ held }: { held: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden className="flex-none">
    <circle cx="7.500" cy="7.500" r="5.800" fill={held ? '#d9d6c8' : 'none'} stroke={held ? '#d9d6c8' : '#6f6c61'} strokeWidth="1.400" strokeDasharray={held ? undefined : '2.200 2.200'} />
  </svg>
);
export const SealPip = ({ omen, next }: { omen?: 'hollow' | 'marked'; next?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="flex-none">
    {omen === 'marked' ? (
      <><circle cx="8" cy="8" r="6.300" fill="#c4412f" /><path d="M5.500 5.500l5 5M10.500 5.500l-5 5" stroke="#0a0b0a" strokeWidth="1.600" /></>
    ) : omen === 'hollow' ? (
      <circle cx="8" cy="8" r="5.600" fill="none" stroke="#a3a092" strokeWidth="1.400" />
    ) : (
      <><circle cx="8" cy="8" r="6.300" fill={next ? '#e0a458' : '#6b4a1e'} />{next && <circle cx="8" cy="8" r="2.200" fill="#0a0b0a" />}</>
    )}
  </svg>
);
