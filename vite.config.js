import { defineConfig } from 'vite';
import { resolve } from 'path';
import { existsSync } from 'fs';

const isDev = process.env.NODE_ENV === 'development';

function localesJsonProxy() {
  return {
    name: 'locales-json-proxy',
    configureServer(server) {
      server.middlewares.use('/locales', async (req, res, next) => {
        const url = req.url;
        if (!url || !url.endsWith('.json')) {
          return next();
        }
        const locale = url.replace(/^\//, '').replace('.json', '');
        const jsPath = resolve(process.cwd(), 'locales', `${locale}.js`);
        if (!existsSync(jsPath)) {
          return next();
        }
        try {
          const mod = await server.ssrLoadModule(`/locales/${locale}.js`);
          const data = mod.default || mod;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify(data, null, 2));
        } catch (error) {
          console.error(`[locales-json-proxy] Failed to load ${locale}.js:`, error.message);
          next();
        }
      });
    },
  };
}

function compileLocalesPlugin() {
  return {
    name: 'compile-locales',
    enforce: 'post',
    async writeBundle() {
      const { compileLocales } = await import('./build/generators/locales-generator.js');
      compileLocales();
    },
  };
}

function forceMinifyPlugin() {
  return {
    name: 'force-minify',
    enforce: 'post',
    async generateBundle(_, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type === 'chunk' && fileName.endsWith('.js')) {
          const esbuild = await import('esbuild');
          const result = await esbuild.transform(chunk.code, {
            minify: true,
            legalComments: 'none',
            target: 'es2020',
            format: 'esm',
            treeShaking: true,
          });
          chunk.code = result.code.trimEnd().replace(/\n/g, '\\n');
        }
      }
    },
  };
}

export default defineConfig(async () => {
  if (!isDev) {
    const { spawn } = await import('child_process');
    await new Promise((res, rej) => {
      const buildProcess = spawn('node', ['build/build.js', '--yes'], {
        cwd: process.cwd(),
        stdio: 'inherit',
      });
      buildProcess.on('close', (code) => {
        if (code === 0) res();
        else rej(new Error(`build/build.js exited with code ${code}`));
      });
    });
  }

  return {
    root: '.',
    publicDir: 'public',
    plugins: isDev
      ? [localesJsonProxy(), compileLocalesPlugin()]
      : [forceMinifyPlugin(), compileLocalesPlugin()],
    server: {
      host: '0.0.0.0',
      port: 3000,
      open: false,
      cors: {
        origin: '*',
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
        credentials: true,
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      minify: false,
      sourcemap: isDev,
      lib: {
        entry: 'src/main.js',
        name: 'MicroApp',
        formats: ['es'],
        fileName: () => 'main.js',
      },
      rollupOptions: {
        output: {
          assetFileNames: 'assets/[name].[hash][extname]',
          chunkFileNames: 'assets/[name].[hash].js',
        },
      },
    },
    esbuild: {
      legalComments: 'none',
    },
  };
});
