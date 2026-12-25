import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { AppController } from '@/app/controller';
import type { AppState } from '@/app/store';

export const AppContext = createContext<AppController | null>(null);

export function useApp(): AppController {
  const app = useContext(AppContext);
  if (!app) throw new Error('AppContext is missing');
  return app;
}
export function useAppState<T>(pick: (s: AppState) => T): T {
  return useStore(useApp().store, useShallow(pick));
}
