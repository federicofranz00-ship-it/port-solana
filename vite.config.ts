import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';

/**
 * Dev-only endpoint used by /dev/gallery to publish a chosen variant:
 *   POST /__assets/choose?id=<assetId>&n=<variant>
 * Runs tools/process.mjs choose + tools/atlas.mjs.
 */
function assetTools(): Plugin {
  const run = (args: string[]) =>
    new Promise<string>((ok, fail) =>
      execFile(process.execPath, args, { cwd: __dirname }, (err, out, errOut) =>
        err ? fail(new Error(errOut || err.message)) : ok(out),
      ),
    );
  return {
    name: 'asset-tools',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__assets/choose', async (req, res) => {
        const url = new URL(req.url ?? '', 'http://x');
        const id = url.searchParams.get('id') ?? '';
        const n = url.searchParams.get('n') ?? '';
        if (req.method !== 'POST' || !/^[a-z0-9_]+$/.test(id) || !/^\d+$/.test(n)) {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        try {
          const out = await run(['tools/process.mjs', 'choose', id, n]);
          await run(['tools/atlas.mjs']);
          res.end(out);
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [preact(), assetTools()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        gallery: resolve(__dirname, 'dev/gallery/index.html'),
      },
    },
  },
});
