import { defineConfig } from 'tsdown';
export default defineConfig({ entry: ['src/index.ts', 'src/cli.ts'], format: 'esm', platform: 'node', target: 'node22.13', dts: true, outExtensions: () => ({ js: '.mjs', dts: '.d.mts' }) });
