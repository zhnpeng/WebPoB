import type { Build, GameId } from '@webpob/core';

const DEFAULT_IMPORT_TIMEOUT_MS = 15_000;
interface ImportWorkerOptions { kind?: 'wegame' | 'maxroll-planner'; proxy?: string; signal?: AbortSignal }
interface ImportWorkerResult { build: Build; game: GameId; skippedGemsCount?: number }

/**
 * Decodes AND parses a PoB share code (or raw XML) into a `Build` inside a dedicated,
 * terminable Web Worker with a strict wall-clock budget so hostile high-ratio or
 * pathological XML payloads never block the main thread.
 * Falls back to bounded in-thread parsing only in non-Worker environments (e.g. Node tests).
 */
export async function importBuildInWorker(
  input: string,
  timeoutMs = DEFAULT_IMPORT_TIMEOUT_MS,
  options?: ImportWorkerOptions,
): Promise<ImportWorkerResult> {
  if (typeof Worker === 'undefined') {
    if (options?.kind === 'wegame') throw new Error('Isolated WeGame import requires a Web Worker');
    if (options?.kind === 'maxroll-planner') throw new Error('Isolated Maxroll planner import requires a Web Worker');
    const codec = await import('@webpob/codec');
    const trimmed = input.trim();
    const xml = trimmed.startsWith('<') ? trimmed : codec.decodePobCodeToXml(trimmed);
    const { build } = codec.importBuildFromCode(xml);
    return { build, game: build.game };
  }

  return new Promise<ImportWorkerResult>((resolve, reject) => {
    options?.signal?.throwIfAborted();
    const worker = new Worker(new URL('./importPob.worker.ts', import.meta.url), {
      type: 'module',
    });
    const reqId = Date.now() + Math.floor(Math.random() * 100_000);
    let settled = false;

    const finish = () => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', abort);
      worker.terminate();
      return true;
    };

    const timer = setTimeout(() => {
      if (finish()) {
        reject(new Error(`PoB import timed out after ${timeoutMs}ms (terminated worker).`));
      }
    }, timeoutMs);
    const abort = () => { if (finish()) reject(options?.signal?.reason ?? new Error('Import cancelled')); };
    options?.signal?.addEventListener('abort', abort, { once: true });

    worker.onmessage = (
      event: MessageEvent<
        | ({ id: number; ok: true } & ImportWorkerResult)
        | { id: number; ok: false; error: string }
      >,
    ) => {
      const data = event.data;
      if (!data || data.id !== reqId) return;
      if (!finish()) return;
      if (data.ok) {
        resolve({ build: data.build, game: data.game,
          ...(data.skippedGemsCount !== undefined && { skippedGemsCount: data.skippedGemsCount }) });
      } else {
        reject(new Error(data.error || 'Failed to import PoB code'));
      }
    };

    worker.onerror = (err) => {
      if (finish()) {
        reject(new Error(err.message || 'PoB import worker crashed'));
      }
    };

    try { worker.postMessage({ id: reqId, input, ...(options?.kind ? { kind: options.kind, proxy: options.proxy } : {}) }); }
    catch (error) { if (finish()) reject(error); }
  });
}

export function importWeGameBuildInWorker(input: string, proxy: string, signal?: AbortSignal) {
  return importBuildInWorker(input, DEFAULT_IMPORT_TIMEOUT_MS, { kind: 'wegame', proxy, signal });
}

export function importMaxrollPoe2PlannerInWorker(input: string, proxy: string, signal?: AbortSignal) {
  return importBuildInWorker(input, DEFAULT_IMPORT_TIMEOUT_MS, { kind: 'maxroll-planner', proxy, signal });
}
