import '@fontsource-variable/schibsted-grotesk';
import '@fontsource/ibm-plex-mono/400.css';
import { createRoot } from 'react-dom/client';
import { AppController } from '@/app/controller';
import { App } from '@/ui/App';
import '@/ui/styles.css';

const controller = new AppController();
// Read-only hook for the end-to-end tests and for bug reports.
(window as { worldwalk?: unknown }).worldwalk = controller;
createRoot(document.getElementById('root')!).render(<App controller={controller} />);
