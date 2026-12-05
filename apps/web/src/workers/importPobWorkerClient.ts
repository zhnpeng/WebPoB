import type { Build, GameId } from '@webpob/core';

const DEFAULT_IMPORT_TIMEOUT_MS = 15_000;

/**
 * Decodes AND parses a PoB share code (or raw XML) into a `Build` inside a dedicated,
 * terminable Web Worker with a strict wall-clock budget so hostile high-ratio or
 * pathological XML payloads never block the main thread.
 * Falls back to bounded in-thread parsing only in non-Worker environments (e.g. Node tests).
 */
export async function importBuildInWorker(
  input: string,
  timeoutMs = DEFAULT_IMPORT_TIMEOUT_MS,
): Promise<{ build: Build; game: GameId }> {
  if (typeof Worker === 'undefined') {
    const codec = await import('@webpob/codec');
    const trimmed = input.trim();
    const xml = trimmed.startsWith('<') ? trimmed : codec.decodePobCodeToXml(trimmed);
    const { build } = codec.importBuildFromCode(xml);
    return { build, game: build.game };
  }

  return new Promise<{ build: Build; game: GameId }>((resolve, reject) => {
    const worker = new Worker(new URL('./importPob.worker.ts', import.meta.url), {
      type: 'module',
    });
    const reqId = Date.now() + Math.floor(Math.random() * 100_000);
    let settled = false;

    const finish = () => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      return true;
    };

    const timer = setTimeout(() => {
      if (finish()) {
        reject(new Error(`PoB import timed out after ${timeoutMs}ms (terminated worker).`));
      }
    }, timeoutMs);

    worker.onmessage = (
      event: MessageEvent<
        | { id: number; ok: true; build: Build; game: GameId }
        | { id: number; ok: false; error: string }
      >,
    ) => {
      const data = event.data;
      if (!data || data.id !== reqId) return;
      if (!finish()) return;
      if (data.ok) {
        resolve({ build: data.build, game: data.game });
      } else {
        reject(new Error(data.error || 'Failed to import PoB code'));
      }
    };

    worker.onerror = (err) => {
      if (finish()) {
        reject(new Error(err.message || 'PoB import worker crashed'));
      }
    };

    worker.postMessage({ id: reqId, input });
  });
}
