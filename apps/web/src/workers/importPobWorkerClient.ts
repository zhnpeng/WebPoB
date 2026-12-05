import type { GameId } from '@webpob/core';

const DEFAULT_DECODE_TIMEOUT_MS = 8_000;

/**
 * Decodes a PoB share code (or raw XML) in a dedicated, terminable Web Worker with a strict
 * wall-clock budget so hostile high-ratio or pathological inputs never block the main thread.
 * Falls back to bounded in-thread decoding only in non-Worker environments (e.g. unit tests).
 */
export async function decodePobInputInWorker(
  input: string,
  timeoutMs = DEFAULT_DECODE_TIMEOUT_MS,
): Promise<{ xml: string; game: GameId }> {
  if (typeof Worker === 'undefined') {
    const codec = await import('@webpob/codec');
    const trimmed = input.trim();
    const xml = trimmed.startsWith('<') ? trimmed : codec.decodePobCodeToXml(trimmed);
    const game: GameId = /<PathOfBuilding2\b/i.test(xml) ? 'poe2' : 'poe1';
    return { xml, game };
  }

  return new Promise<{ xml: string; game: GameId }>((resolve, reject) => {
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
        reject(new Error(`PoB decode timed out after ${timeoutMs}ms (terminated worker).`));
      }
    }, timeoutMs);

    worker.onmessage = (
      event: MessageEvent<
        | { id: number; ok: true; xml: string; game: GameId }
        | { id: number; ok: false; error: string }
      >,
    ) => {
      const data = event.data;
      if (!data || data.id !== reqId) return;
      if (!finish()) return;
      if (data.ok) {
        resolve({ xml: data.xml, game: data.game });
      } else {
        reject(new Error(data.error || 'Failed to decode PoB code'));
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
