import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    solid: 'src/solid.ts',
    svelte: 'src/svelte.ts',
    vue: 'src/vue.ts',
    angular: 'src/angular.ts',
    tc39: 'src/tc39.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
  external: [
    '@synclane/core',
    '@synclane/core/snapshot',
    'solid-js',
    'svelte',
    'vue',
    '@angular/core',
  ],
});
