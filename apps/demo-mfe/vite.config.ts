import { synclaneGuardPlugin } from '@synclane/guard/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [synclaneGuardPlugin({ enabled: true })],
});
