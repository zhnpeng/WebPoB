import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { onRequest } from '../functions/api/proxy';

// This is a Node/Web transport adapter. Target, redirect, credential and upstream
// size/deadline policy belongs exclusively to the production Pages Function.
const MAX_LOCAL_BODY_BYTES = 64 * 1024;

function attachLocalEdgeRoutes(
  middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  },
  versionJson: string,
) {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/version.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.end(versionJson);
      return;
    }
    if (pathname?.replace(/\/+$/, '') !== '/api/proxy') return next();

    const chunks: Buffer[] = [];
    const controller = new AbortController();
    let totalBytes = 0;
    let finished = false;
    const canWrite = () => !finished && !res.destroyed && !res.writableEnded;
    const fail = (status: number, error: string) => {
      if (!canWrite()) return;
      finished = true;
      chunks.length = 0;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(JSON.stringify({ error }));
    };
    const disconnect = () => {
      finished = true;
      chunks.length = 0;
      controller.abort();
    };
    req.on('aborted', disconnect);
    req.on('error', () => {
      fail(400, 'Request body could not be read');
      disconnect();
    });
    res.on('close', disconnect);
    res.on('error', disconnect);
    req.on('data', (chunk: Buffer) => {
      if (finished) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_LOCAL_BODY_BYTES) {
        fail(413, 'Request body too large');
        // Continue draining input so the client can receive the JSON response.
        // Destroying the request here can reset the socket before it is sent.
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (finished) return;
      void (async () => {
        try {
          const method = req.method ?? 'GET';
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
          }
          const body = Buffer.concat(chunks);
          chunks.length = 0;
          const request = new Request(`http://${req.headers.host ?? '127.0.0.1:4173'}${rawUrl}`, {
            method,
            headers,
            signal: controller.signal,
            body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : body,
          });
          const response = await onRequest({ request });
          if (!canWrite()) {
            await response.body?.cancel();
            return;
          }
          // Read before setting headers so conversion failures have a clean JSON error.
          const output = Buffer.from(await response.arrayBuffer());
          if (!canWrite()) return;
          res.statusCode = response.status;
          response.headers.forEach((value, key) => {
            if (key !== 'content-encoding' && key !== 'content-length') res.setHeader(key, value);
          });
          finished = true;
          res.end(output);
        } catch {
          // Transport errors can include local paths or provider internals.
          fail(502, 'Local proxy request failed');
        }
      })();
    });
  });
}

export function localEdgeRoutesPlugin(versionJson: string): Plugin {
  return {
    name: 'emit-version-json',
    configureServer(server) {
      attachLocalEdgeRoutes(server.middlewares, versionJson);
    },
    configurePreviewServer(server) {
      attachLocalEdgeRoutes(server.middlewares, versionJson);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: versionJson });
    },
  };
}
