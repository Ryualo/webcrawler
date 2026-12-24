import { useEffect, useRef } from 'react';

export const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest?.('input:not([type=range]):not([type=checkbox]), textarea, select');
};

/** Window-level shortcuts, ignored while typing or while a dialog is open. */
export function useKeys(handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      ref.current(e);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}
export const keyName = (code: string) => code.replace(/^Key|^Digit/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
