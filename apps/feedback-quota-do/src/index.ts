/**
 * Strongly consistent, globally serialized Cloudflare Durable Object enforcing strict
 * cross-edge global + per-IP sliding-window quotas for WebPoB's `/api/feedback` endpoint.
 *
 * Unlike Cloudflare's native Rate Limiting API (which is approximate and scoped per PoP),
 * a single named Durable Object instance (`idFromName('global')`) serializes all quota
 * checks across every Cloudflare edge location globally.
 *
 * Public HTTP access to the Worker entrypoint returns 404; only bound Cloudflare Pages
 * Functions (`[[durable_objects.bindings]]`) can invoke `FeedbackQuotaDO`.
 */

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
}

export interface QuotaCheckRequest {
  ip: string;
  maxPerWindow: number;
  globalMaxPerWindow: number;
  windowMs: number;
  cooldownMs: number;
}

export type QuotaCheckResponse =
  | { allowed: true; globalUsed: number; ipUsed: number }
  | {
      allowed: false;
      reason: 'cooldown' | 'ip_window' | 'global_window' | 'saturated';
      retryAfterSec: number;
    };

interface IpQuotaBucket {
  timestamps: number[];
  lastAt: number;
}

interface PersistedQuotaState {
  global: number[];
  ips: Record<string, IpQuotaBucket>;
}

const STORAGE_KEY = 'quota_state_v1';
const MAX_TRACKED_IPS = 2000;
const MIN_WINDOW_MS = 1_000;
const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function clampInt(raw: unknown, min: number, max: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const n = Math.floor(raw);
  if (n < min || n > max) return null;
  return n;
}

export class FeedbackQuotaDO {
  private readonly state: DurableObjectStateLike;
  private lockChain: Promise<void> = Promise.resolve();

  constructor(state: DurableObjectStateLike) {
    this.state = state;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true, backend: 'durable_object' }, 200);
    }
    if (request.method !== 'POST' || url.pathname !== '/check') {
      return jsonResponse({ ok: false, code: 'not_found' }, 404);
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonResponse({ ok: false, code: 'invalid_json' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return jsonResponse({ ok: false, code: 'invalid_payload' }, 400);
    }

    const req = rawBody as Record<string, unknown>;
    const ip = typeof req.ip === 'string' ? req.ip.trim().slice(0, 128) : '';
    const maxPerWindow = clampInt(req.maxPerWindow, 1, 1_000);
    const globalMaxPerWindow = clampInt(req.globalMaxPerWindow, 1, 100_000);
    const windowMs = clampInt(req.windowMs, MIN_WINDOW_MS, MAX_WINDOW_MS);
    const cooldownMs = clampInt(req.cooldownMs, 0, 300_000);

    if (
      !ip ||
      maxPerWindow === null ||
      globalMaxPerWindow === null ||
      windowMs === null ||
      cooldownMs === null
    ) {
      return jsonResponse({ ok: false, code: 'invalid_parameters' }, 400);
    }

    return this.runSerialized(async () => {
      const now = Date.now();
      const stored = await this.state.storage.get<PersistedQuotaState>(STORAGE_KEY);
      const data: PersistedQuotaState = {
        global: Array.isArray(stored?.global)
          ? stored.global.filter((ts) => typeof ts === 'number' && now - ts < windowMs)
          : [],
        ips: {},
      };

      if (stored?.ips && typeof stored.ips === 'object') {
        for (const [k, bucket] of Object.entries(stored.ips)) {
          if (!bucket || !Array.isArray(bucket.timestamps)) continue;
          const active = bucket.timestamps.filter((ts) => typeof ts === 'number' && now - ts < windowMs);
          const lastAt = typeof bucket.lastAt === 'number' ? bucket.lastAt : 0;
          if (active.length > 0 || (cooldownMs > 0 && now - lastAt < cooldownMs)) {
            data.ips[k] = { timestamps: active, lastAt };
          }
        }
      }

      const ipKey = `ip:${ip}`;
      const ipEntry = Object.hasOwn(data.ips, ipKey) ? data.ips[ipKey] : undefined;

      // 1. Check per-IP cooldown first (never burns global budget on rejected IP)
      if (ipEntry && cooldownMs > 0 && ipEntry.lastAt > 0 && now - ipEntry.lastAt < cooldownMs) {
        const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - ipEntry.lastAt)) / 1000));
        return jsonResponse(
          { allowed: false, reason: 'cooldown', retryAfterSec } satisfies QuotaCheckResponse,
          429,
        );
      }

      // 2. Check per-IP sliding window first (never burns global budget on rejected IP)
      if (ipEntry && ipEntry.timestamps.length >= maxPerWindow) {
        const oldest = ipEntry.timestamps[0]!;
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
        return jsonResponse(
          { allowed: false, reason: 'ip_window', retryAfterSec } satisfies QuotaCheckResponse,
          429,
        );
      }

      // 3. Fail closed if active IP table is saturated (never evicts active in-window IPs)
      if (!ipEntry && Object.keys(data.ips).length >= MAX_TRACKED_IPS) {
        return jsonResponse(
          { allowed: false, reason: 'saturated', retryAfterSec: 30 } satisfies QuotaCheckResponse,
          429,
        );
      }

      // 4. Enforce strict cross-edge global budget
      if (data.global.length >= globalMaxPerWindow) {
        const oldest = data.global[0]!;
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
        return jsonResponse(
          { allowed: false, reason: 'global_window', retryAfterSec } satisfies QuotaCheckResponse,
          429,
        );
      }

      // 5. Atomically admit & persist both IP and global timestamps inside the single serialized turn
      const nextBucket: IpQuotaBucket = ipEntry ?? { timestamps: [], lastAt: 0 };
      nextBucket.timestamps.push(now);
      nextBucket.lastAt = now;
      data.ips[ipKey] = nextBucket;
      data.global.push(now);

      await this.state.storage.put(STORAGE_KEY, data);
      return jsonResponse(
        {
          allowed: true,
          globalUsed: data.global.length,
          ipUsed: nextBucket.timestamps.length,
        } satisfies QuotaCheckResponse,
        200,
      );
    });
  }
}

export default {
  async fetch(): Promise<Response> {
    return jsonResponse({ ok: false, code: 'not_found' }, 404);
  },
};
