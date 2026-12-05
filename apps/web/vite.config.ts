import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { onRequest as proxyOnRequest } from './functions/api/proxy';

function readGit(cmd: string, fallback: string): string {
  try {
    const value = execSync(cmd, { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function timelessR2Development(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/timeless-lut/')) return next();
    const directory = process.env.WEBPOB_TIMELESS_R2_DIR;
    if (!directory) { res.statusCode = 404; res.end('Not found'); return; }
    const key = req.url.split('?')[0]!.slice('/api/timeless-lut/'.length);
    if (!/^(gv|abyss-(?:tecrod|ulaman|kurgal|amanamu|zorath))\/[a-z0-9-]+\.bin$/.test(key)) { res.statusCode = 400; res.end('Invalid key'); return; }
    const stream = fs.createReadStream(path.join(directory, key));
    stream.on('error', () => { res.statusCode = 404; res.end('Not found'); });
    stream.on('open', () => {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      if (req.method === 'HEAD') { stream.destroy(); res.end(); } else stream.pipe(res);
    });
  };
  return { name: 'timeless-r2-development', configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); } };
}

const appVersion: string =
  JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')).version ?? '0.0.0';
const gitSha = readGit('git rev-parse --short HEAD', 'dev');
const branchRaw = readGit('git rev-parse --abbrev-ref HEAD', 'main');
const gitBranch = branchRaw === 'HEAD' ? 'main' : branchRaw;
const gitTag = readGit('git describe --tags --exact-match', '');
const builtAt = new Date().toISOString();

interface RawChangelogEntry {
  version: string;
  date?: string;
  notes: {
    'zh-CN'?: string[];
    'zh-TW'?: string[];
    en?: string[];
  };
}

function compareSemverBuild(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function loadVersionChangelog(currentVersion: string, currentBuiltAt: string): RawChangelogEntry[] {
  const normalizedCurrent = currentVersion.replace(/^v/i, '').trim();
  const entries: RawChangelogEntry[] = [];
  const changelogPath = path.resolve(__dirname, 'changelog.json');
  try {
    const raw = JSON.parse(fs.readFileSync(changelogPath, 'utf8'));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (item && typeof item.version === 'string' && item.notes && typeof item.notes === 'object') {
          const ver = item.version.replace(/^v/i, '').trim();
          if (normalizedCurrent && compareSemverBuild(ver, normalizedCurrent) > 0) {
            continue;
          }
          entries.push({
            version: ver,
            date: typeof item.date === 'string' ? item.date : undefined,
            notes: {
              'zh-CN': Array.isArray(item.notes['zh-CN']) ? item.notes['zh-CN'].map(String) : undefined,
              'zh-TW': Array.isArray(item.notes['zh-TW']) ? item.notes['zh-TW'].map(String) : undefined,
              en: Array.isArray(item.notes.en) ? item.notes.en.map(String) : undefined,
            },
          });
        }
      }
    }
  } catch {
    // ignore missing/malformed changelog.json
  }

  if (normalizedCurrent && !entries.some((e) => e.version === normalizedCurrent)) {
    // Fallback: synthesize from releases.json matching currentVersion if maintainer bumped without editing changelog.json
    try {
      const releasesPath = path.resolve(__dirname, '../../releases.json');
      const rel = JSON.parse(fs.readFileSync(releasesPath, 'utf8')) as {
        releases?: Array<{ version?: string; notes?: string; deployedAt?: string }>;
      };
      const matched = rel.releases?.find((r) => String(r.version ?? '').replace(/^v/i, '') === normalizedCurrent);
      const fallbackText = typeof matched?.notes === 'string' ? matched.notes.trim() : '';
      if (fallbackText) {
        entries.unshift({
          version: normalizedCurrent,
          date:
            typeof matched?.deployedAt === 'string'
              ? matched.deployedAt.slice(0, 10)
              : currentBuiltAt.slice(0, 10),
          notes: { en: [fallbackText] },
        });
      }
    } catch {
      // ignore fallback errors
    }
  }

  return entries.slice(0, 8);
}

const versionInfo = {
  version: appVersion,
  gitSha,
  gitTag,
  branch: gitBranch,
  builtAt,
  changelog: loadVersionChangelog(appVersion, builtAt),
};
const versionJson = `${JSON.stringify(versionInfo, null, 2)}\n`;

function attachLocalEdgeRoutes(middlewares: {
  use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
}) {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/version.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.end(versionJson);
      return;
    }
    if (pathname?.replace(/\/+$/, '') !== '/api/proxy') {
      next();
      return;
    }
    const MAX_DEV_PROXY_BODY_BYTES = 64 * 1024;
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let exceeded = false;
    req.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_DEV_PROXY_BODY_BYTES) {
        exceeded = true;
        chunks.length = 0;
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Request body too large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (exceeded) return;
      void (async () => {
        try {
          const host = req.headers.host ?? '127.0.0.1:4173';
          const method = req.method ?? 'GET';
          const bodyBuf = Buffer.concat(chunks);
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers[k] = v;
            else if (Array.isArray(v)) headers[k] = v.join(', ');
          }
          const webReq = new Request(`http://${host}${rawUrl}`, {
            method,
            headers,
            body:
              method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
                ? undefined
                : bodyBuf,
          });
          const webRes = await proxyOnRequest({ request: webReq });
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (lower === 'content-encoding' || lower === 'content-length') return;
            res.setHeader(key, value);
          });
          res.end(Buffer.from(await webRes.arrayBuffer()));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      })();
    });
  });
}

function emitVersionJson(): Plugin {
  return {
    name: 'emit-version-json',
    configureServer(server) {
      attachLocalEdgeRoutes(server.middlewares);
    },
    configurePreviewServer(server) {
      attachLocalEdgeRoutes(server.middlewares);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: versionJson });
    },
  };
}

const BROWSER_ITEM_TEMPLATES_STUB = path.resolve(
  __dirname,
  '../../packages/i18n/src/officialItemTemplatesSource.browser.ts',
);

/**
 * Replaces the 360 kB Node JSON template import with a zero-byte browser stub in
 * both main-thread and Web Worker bundles; runtime loads `/data/i18n-item-templates.json`
 * once and shares it via HTTP cache / Service Worker.
 */
function browserItemTemplatesPlugin(): Plugin {
  return {
    name: 'browser-item-templates-stub',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        importer &&
        importer.includes('packages/i18n') &&
        /(?:^|\/)officialItemTemplatesSource(?:\.js|\.ts)?$/.test(source)
      ) {
        return BROWSER_ITEM_TEMPLATES_STUB;
      }
      return null;
    },
  };
}

function resolveConfiguredCdnOrigin(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\/data$/i, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export default defineConfig(({ mode }) => {
  const rootDir = path.resolve(__dirname, '../..');
  const rootEnv = loadEnv(mode, rootDir, 'VITE_');
  const appEnv = loadEnv(mode, __dirname, 'VITE_');
  const resolvedCdnBase =
    process.env.VITE_DATA_CDN_BASE ?? appEnv.VITE_DATA_CDN_BASE ?? rootEnv.VITE_DATA_CDN_BASE ?? '';
  const cdnOrigin = resolveConfiguredCdnOrigin(resolvedCdnBase);

  const dataCdnHtmlHintPlugin: Plugin = {
    name: 'data-cdn-preconnect-hint',
    transformIndexHtml(html) {
      if (!cdnOrigin) return html;
      return html.replace(
        '</head>',
        `    <link rel="preconnect" href="${cdnOrigin}" crossorigin />\n  </head>`,
      );
    },
  };

  return {
    plugins: [
      browserItemTemplatesPlugin(),
      react(),
      tailwindcss(),
      emitVersionJson(),
      dataCdnHtmlHintPlugin,
      timelessR2Development(),
    ],
    worker: {
      format: 'es',
      plugins: () => [browserItemTemplatesPlugin()],
    },
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __GIT_SHA__: JSON.stringify(gitSha),
      __BUILT_AT__: JSON.stringify(builtAt),
      'import.meta.env.VITE_DATA_CDN_BASE': JSON.stringify(resolvedCdnBase),
    },
  resolve: {
    alias: [
      {
        find: '@webpob/calc/lite',
        replacement: path.resolve(__dirname, '../../packages/calc/src/lite.ts'),
      },
      {
        find: '@webpob/calc/diagnostics',
        replacement: path.resolve(__dirname, '../../packages/calc/src/diagnostics.ts'),
      },
      {
        find: '@webpob/calc/localItem',
        replacement: path.resolve(__dirname, '../../packages/calc/src/localItem.ts'),
      },
      {
        find: '@webpob/core',
        replacement: path.resolve(__dirname, '../../packages/core/src/index.ts'),
      },
      {
        find: '@webpob/i18n',
        replacement: path.resolve(__dirname, '../../packages/i18n/src/index.ts'),
      },
      {
        find: '@webpob/data',
        replacement: path.resolve(__dirname, '../../packages/data/src/index.ts'),
      },
      {
        find: '@webpob/codec',
        replacement: path.resolve(__dirname, '../../packages/codec/src/index.ts'),
      },
      {
        find: '@webpob/calc',
        replacement: path.resolve(__dirname, '../../packages/calc/src/index.ts'),
      },
    ],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'lucide-icons';
          }
          if (id.includes('node_modules/zustand')) {
            return 'utils-vendor';
          }
          if (id.includes('node_modules/pako')) {
            return 'pako-vendor';
          }
          if (
            (id.includes('/packages/data/') && !id.includes('spectreCatalog')) ||
            id.includes('/packages/i18n/')
          ) {
            return 'webpob-data';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  };
});
