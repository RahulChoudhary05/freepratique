import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://freepratique.pages.dev',
  trailingSlash: 'never',
  build: { format: 'file' },
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  integrations: [sitemap({ filter: page => !page.endsWith('/404') })],
  vite: { build: { assetsInlineLimit: 0 }, worker: { format: 'es' }, server: { fs: { allow: ['..'] } } },
});
