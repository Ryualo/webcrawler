import { create } from 'zustand';

export type Panel = null | 'create' | 'join' | 'howto' | 'settings' | 'history';

interface UiState {
  panel: Panel;
  joinCode: string;
  chatOpen: boolean;
  unread: number;
  /** The mouse is captured for looking around. */
  locked: boolean;
  captions: { id: number; text: string }[];
  toast: string | null;
  /** Fullscreen black, used to cut between cameras. */
  veil: boolean;
  open: (p: Panel) => void;
  set: (s: Partial<UiState>) => void;
}

export const useUi = create<UiState>((set) => ({
  panel: null, joinCode: '', chatOpen: false, unread: 0, locked: false, captions: [], toast: null, veil: false,
  open: (panel) => set({ panel }),
  set: (s) => set(s),
}));

let captionId = 0;
export function caption(text: string) {
  const id = ++captionId;
  useUi.setState((s) => ({ captions: [...s.captions.slice(-2), { id, text }] }));
  setTimeout(() => useUi.setState((s) => ({ captions: s.captions.filter((c) => c.id !== id) })), 4_000);
}

let toastTimer = 0;
export function toast(text: string) {
  clearTimeout(toastTimer);
  useUi.setState({ toast: text });
  toastTimer = window.setTimeout(() => useUi.setState({ toast: null }), 3_600);
}
