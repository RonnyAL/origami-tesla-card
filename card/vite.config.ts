import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';

const CARD_ROOT = realpathSync(__dirname);
const FRONTEND = resolve(__dirname, '../custom_components/origami_tesla/frontend');
const DEV_DIR = resolve(process.env.ORIGAMI_TESLA_DEV_DIR || resolve(__dirname, '../../.origami-tesla-dev'));
const BUNDLE_NAME = 'origami-tesla-card.js';
const DEPENDENCY_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const DATA_URL = /data:[a-z][a-z0-9.+-]*\/[a-z0-9.+-]+(?:;[^,'"`\s\\]+)*,[^'"`\s\\]+/gi;
// The locked Three.js GLTFLoader uses two tiny images to detect WebP and AVIF support.
const CODEC_PROBES = new Set([
  '4bdb62935f073d0dd2478e28c6b400c798cd79cb156ff0fd9a2a76f7caea4dcf',
  'ca67202396a5c10d98130cfd43d559f46c44a0b9c5eb6a0c2714263934002b66',
]);

function productionModules(): Plugin {
  return {
    name: 'origami-tesla-production-modules',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const path = relative(CARD_ROOT, id);
      const extension = extname(path);
      if (path.startsWith(`src${sep}`) && extension === '.ts') return;
      if (path.startsWith(`node_modules${sep}`) && DEPENDENCY_EXTENSIONS.has(extension)) return;
      this.error(`Disallowed production module: ${id}. Load vehicle assets through the runtime pack manifest.`);
    },
    generateBundle(_, bundle) {
      const entry = bundle[BUNDLE_NAME];
      if (Object.keys(bundle).length !== 1 || entry?.type !== 'chunk' ||
          entry.imports.length || entry.dynamicImports.length || entry.referencedFiles.length) {
        this.error('Expected one self-contained JavaScript module for Home Assistant.');
      }
      for (const [url] of entry.code.matchAll(DATA_URL)) {
        if (!CODEC_PROBES.has(createHash('sha256').update(url).digest('hex'))) {
          this.error('Embedded data URL in production module. Load pack assets at runtime.');
        }
      }
    },
  };
}

export default defineConfig(({ command }) => ({
  root: __dirname,
  plugins: [productionModules()],
  publicDir: command === 'serve' ? DEV_DIR : false,
  build: {
    outDir: FRONTEND, emptyOutDir: false, copyPublicDir: false,
    lib: { entry: resolve(__dirname, 'src/origami-tesla-card.ts'), formats: ['es'], fileName: () => BUNDLE_NAME },
    rollupOptions: { output: { inlineDynamicImports: true } },
    target: 'es2020', sourcemap: false, minify: 'esbuild',
  },
  server: { port: 5174, strictPort: true, open: false },
}));
