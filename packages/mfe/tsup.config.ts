import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    wc: 'src/wc.ts',
    transport: 'src/transport.ts',
    contracts: 'src/contracts.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: 'es2022',
  external: ['@synclane/core', '@synclane/core/snapshot'],
});
