import { createGuardCollector, mountGuardHud } from '@synclane/guard';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './signals-widget.js';
import './ticker-wc.js';

const collector = createGuardCollector();
mountGuardHud(collector, { position: 'bottom-right' });

createRoot(document.getElementById('root')!).render(<App />);
