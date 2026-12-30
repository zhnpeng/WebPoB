#!/usr/bin/env node
import { deflateSync, inflateSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import poe1Fixtures from '../fixtures/ninja/poe1-builds.json' with { type: 'json' };
import poe2Fixtures from '../fixtures/ninja/poe2-builds.json' with { type: 'json' };
import poe2V1Fixtures from '../fixtures/ninja/poe2-1_0-builds.json' with { type: 'json' };
import cnFixtures from '../fixtures/ninja/cn-share-links.json' with { type: 'json' };
import { poe2V1Definitions } from './poe2/v1-e2e.mjs';
import { weaponSet3FixtureXml } from './poe2/v1-fixtures.mjs';
import { installLocalTimelessFixtures } from './timelessE2eFixtures.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT_DIR, 'fixtures/ninja');
const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:4173').replace(/\/+$/, '');
const IS_REMOTE_TARGET = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(BASE_URL);
const BUILD_TIMEOUT_MS = Number(process.env.BUILD_TIMEOUT_MS || (IS_REMOTE_TARGET ? 45_000 : 20_000));

const VIEWPORTS = [
  { name: 'desktop', label: 'Desktop (1440x860)', width: 1440, height: 860, mobile: false },
  { name: 'mobile', label: 'Mobile (390x844)', width: 390, height: 844, mobile: true },
];

// The clipboard belongs to the host OS, even across separate Chrome processes.
export function createAsyncMutex() {
  let tail = Promise.resolve();
  return {
    async acquire() {
      const previous = tail;
      let release;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      return release;
    },
  };
}

const clipboardMutex = createAsyncMutex();

async function withClipboardLock(cdp, fn) {
  const release = await clipboardMutex.acquire();
  try {
    await cdp.send('Page.bringToFront').catch(() => {});
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    return await fn();
  } finally {
    release();
  }
}

const TASK_WEIGHTS = {
  'fn-trilingual-ui-and-calc-parity': 95,
  'fn-skills-dps-sort-and-spectre': 85,
  'fn-trade-weighted-sum': 50,
  'fn-config-filter-and-endgame-jewels': 35,
  'fn-poe1-timeless-trade-e2e': 25,
  'fn-poe1-timeless-jewel-finder': 22,
  'fn-poe2-timeless-jewel-finder': 20,
  'fn-issue9-offence-projectiles-gloves': 19,
  'fn-passive-tree-dealloc-undo': 18,
  'fn-rare-trade-and-timeless-tooltip': 18,
  'fn-anoint-and-tattoo': 17,
};

export function buildViewportSchedule(rows) {
  return rows.flatMap((row, rowIndex) =>
    VIEWPORTS.filter(viewport => !row.desktopOnly || !viewport.mobile).map(viewport => ({
      row, rowIndex, viewport,
      weight: TASK_WEIGHTS[row.id] ?? (row.id.startsWith('fn-') ? 14 : 6),
    })),
  ).sort((a, b) => b.weight - a.weight || a.rowIndex - b.rowIndex || Number(a.viewport.mobile) - Number(b.viewport.mobile));
}

export async function runPoolWithConcurrency(tasks, concurrency, runTask) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error('Concurrency must be a positive integer');
  const results = new Array(tasks.length);
  let nextIndex = 0;
  // Await every worker even if a callback rejects, so cleanup cannot race a task.
  const workers = await Promise.allSettled(Array.from({ length: Math.min(concurrency, tasks.length) }, async (_, workerIndex) => {
    while (nextIndex < tasks.length) {
      const index = nextIndex++;
      results[index] = await runTask(tasks[index], workerIndex);
    }
  }));
  const failure = workers.find(worker => worker.status === 'rejected');
  if (failure) throw failure.reason;
  return results;
}

export async function runScheduledPool(rows, concurrency, runTask, onDone = () => {}) {
  const tasks = buildViewportSchedule(rows);
  const results = rows.map(({ game, id, title, className, ascendancyName, desktopOnly }) => ({
    game, id, title, className, ascendancyName, durationMs: 0,
    ...(desktopOnly ? { mobile: { passed: true, skipped: true, desktopOnly: true, issues: [], pageErrors: [], consoleErrors: [] } } : {}),
  }));
  let completed = 0;
  await runPoolWithConcurrency(tasks, concurrency, async (task, workerIndex) => {
    const started = Date.now();
    let result;
    try {
      result = await runTask(task, workerIndex);
    } catch (error) {
      result = { passed: false, issues: [error instanceof Error ? error.message : String(error)], pageErrors: [], consoleErrors: [] };
    }
    const durationMs = Date.now() - started;
    results[task.rowIndex][task.viewport.name] = result;
    results[task.rowIndex].durationMs += durationMs;
    onDone(task, result, durationMs, ++completed, tasks.length);
  });
  return results;
}

const pollingDelay = poll => poll < 5 ? 20 : poll < 15 ? 45 : 90;

const REQUIRED_ZH_TABS = ['天赋树', '技能', '装备'];
const REQUIRED_ZH_TW_TABS = ['天賦樹', '技能', '裝備'];
const HAS_CJK_RE = /[\u4e00-\u9fff]/;
const BAD_TEXT_PATTERNS = [
  { name: 'NaN', re: /\bNaN\b/ },
  { name: 'undefined', re: /\bundefined\b/ },
  { name: '[object Object]', re: /\[object Object\]/ },
  { name: 'literal \\n escape', re: /\\n/ },
  { name: 'PoE 2 markup leak', re: /\[[^\]|]+\|[^\]]+\]/ },
  { name: 'unresolved placeholder', re: /\{\d+\}/ },
  {
    name: 'raw PoB metadata tag leak',
    re: /\{(?:crafted|fractured|enchant|rune|mutated|crucible|custom|tags:|range:|variant:|scalar:)[^}]*\}/i,
  },
  {
    name: 'raw i18n key',
    re: /\b(?:topbar|tree|stats|nav|sidebar|skills|items|calcs|config|import|notes|timeless)\.[a-zA-Z0-9_]+\b/,
  },
];

// Bilingual class/ascendancy lookup matching packages/data/src/classes.ts
const CLASS_ZH_MAP = {
  poe1: {
    Witch: '女巫',
    Elementalist: '元素使',
    Occultist: '秘术家',
    Necromancer: '死灵师',
    Ranger: '游侠',
    Deadeye: '锐眼',
    Pathfinder: '追猎者',
    Warden: '守望者',
    Duelist: '决斗者',
    Slayer: '处刑者',
    Gladiator: '卫士',
    Champion: '冠军',
    Marauder: '野蛮人',
    Juggernaut: '勇士',
    Berserker: '暴徒',
    Chieftain: '酋长',
    Templar: '圣堂武僧',
    Inquisitor: '判官',
    Hierophant: '圣宗',
    Guardian: '守护者',
    Shadow: '暗影刺客',
    Trickster: '欺诈师',
    Assassin: '刺客',
    Saboteur: '破坏者',
    Scion: '贵族',
    Ascendant: '升华使徒',
    Reliquarian: '圣物师',
    Luminary: '辉光使者',
  },
  poe2: {
    Sorceress: '魔巫',
    Stormweaver: '风暴编织者',
    Chronomancer: '塑时术师',
    'Disciple of Varashta': '瓦拉煞的门徒',
    Monk: '行者',
    Invoker: '祈求者',
    'Acolyte of Chayula': '夏乌拉追随者',
    'Martial Artist': '武圣',
    Ranger: '游侠',
    Deadeye: '锐眼',
    Pathfinder: '追猎者',
    Warrior: '战士',
    Titan: '泰坦',
    Warbringer: '战争使者',
    'Smith of Kitava': '奇塔弗匠师',
    Mercenary: '佣兵',
    Witchhunter: '猎巫人',
    'Gemling Legionnaire': '古灵使徒斗士',
    Tactician: '战术家',
    Witch: '女巫',
    Infernalist: '驱炎使',
    'Blood Mage': '命源法师',
    Lich: '巫妖',
    'Abyssal Lich': '深渊巫妖',
    Huntress: '女猎手',
    Amazon: '亚马逊',
    Ritualist: '仪祭师',
    'Spirit Walker': '灵魂行者',
    Druid: '德鲁伊',
    Oracle: '神谕者',
    Shaman: '萨满',
    Duelist: '决斗者',
    'Master at Arms': '武器大师',
    Knight: '骑士',
    Shadow: '暗影',
    Assassin: '刺客',
    Infiltrator: '潜行者',
  },
};

// Official GGG Traditional Chinese (zh-TW) class & ascendancy names
const CLASS_ZH_TW_MAP = {
  poe1: {
    Witch: '女巫',
    Elementalist: '元素使',
    Occultist: '秘術家',
    Necromancer: '死靈師',
    Ranger: '遊俠',
    Deadeye: '銳眼',
    Pathfinder: '追獵者',
    Warden: '守林人',
    Duelist: '決鬥者',
    Slayer: '處刑者',
    Gladiator: '衛士',
    Champion: '冠軍',
    Marauder: '野蠻人',
    Juggernaut: '勇士',
    Berserker: '暴徒',
    Chieftain: '酋長',
    Templar: '聖堂武僧',
    Inquisitor: '判官',
    Hierophant: '聖宗',
    Guardian: '守護者',
    Shadow: '暗影刺客',
    Trickster: '詐欺師',
    Assassin: '刺客',
    Saboteur: '破壞者',
    Scion: '貴族',
    Ascendant: '昇華使徒',
    Reliquarian: '遺守使徒',
    Luminary: '輝耀使徒',
  },
  poe2: {
    Sorceress: '女術者',
    Stormweaver: '風暴編織者',
    Chronomancer: '時空幻術師',
    'Disciple of Varashta': '瓦拉什塔門徒',
    Monk: '僧侶',
    Invoker: '祈求者',
    'Acolyte of Chayula': '夏烏拉侍僧',
    'Martial Artist': '武術家',
    Ranger: '遊俠',
    Deadeye: '銳眼',
    Pathfinder: '追獵者',
    Warrior: '戰士',
    Titan: '泰坦',
    Warbringer: '戰爭使者',
    'Smith of Kitava': '奇塔弗工匠',
    Mercenary: '傭兵',
    Witchhunter: '女巫獵人',
    'Gemling Legionnaire': '古靈軍團',
    Tactician: '智勇軍師',
    Witch: '女巫',
    Infernalist: '獄火師',
    'Blood Mage': '血法師',
    Lich: '巫妖',
    'Abyssal Lich': '深淵妖巫',
    Huntress: '女獵人',
    Amazon: '亞馬遜',
    Ritualist: '儀式行者',
    'Spirit Walker': '魂靈行者',
    Druid: '德魯伊',
    Oracle: '天啟先知',
    Shaman: '狂徒薩滿',
  },
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resolveBrowserSelection(env = process.env, existsSync = fs.existsSync) {
  const safeExecName = (filePath) => {
    const normalized = String(filePath).replace(/\\/g, '/');
    return normalized.split('/').filter(Boolean).pop() || 'browser';
  };
  const override = env.CHROME_PATH || env.CHROME_BIN;
  if (override) {
    const variable = env.CHROME_PATH ? 'CHROME_PATH' : 'CHROME_BIN';
    if (existsSync(override)) {
      return {
        binary: override,
        family: 'custom',
        source: variable,
        label: `custom (via ${variable}, binary: ${safeExecName(override)})`,
      };
    }
    throw new Error(`${variable} points to a missing browser executable (verify the configured ${variable} path).`);
  }
  const browser = (env.BROWSER || '').trim().toLowerCase();
  const edgeCandidates = [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const chromeCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  const chromeOnly = browser === 'chrome' || browser === 'chromium';
  const candidates = browser === 'edge' ? edgeCandidates
    : chromeOnly ? chromeCandidates : [...chromeCandidates, ...edgeCandidates];
  const binary = candidates.find(candidate => existsSync(candidate));
  if (binary) {
    const isEdge = edgeCandidates.includes(binary);
    const family = isEdge ? 'edge' : 'chrome';
    const recognizedBrowser = browser === 'edge' || chromeOnly ? browser : '';
    const source = recognizedBrowser ? `BROWSER=${recognizedBrowser}` : 'auto';
    return {
      binary,
      family,
      source,
      label: `${family} (via ${source}, binary: ${safeExecName(binary)})`,
    };
  }
  if (browser === 'edge') {
    throw new Error('BROWSER=edge was requested, but Microsoft Edge executable was not found. Install Microsoft Edge or set CHROME_PATH.');
  }
  if (chromeOnly) {
    throw new Error(`BROWSER=${browser} was requested, but Google Chrome / Chromium executable was not found. Install Chrome or Chromium or set CHROME_PATH.`);
  }
  throw new Error(
    'Could not find Google Chrome / Microsoft Edge / Chromium executable. Set CHROME_PATH=/path/to/browser.',
  );
}

function findChromeBinary() {
  return resolveBrowserSelection().binary;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function loadFixtures() {
  const files = [
    { game: 'poe1', filePath: path.join(FIXTURES_DIR, 'poe1-builds.json') },
    { game: 'poe2', filePath: path.join(FIXTURES_DIR, 'poe2-builds.json') },
    { game: 'poe2', filePath: path.join(FIXTURES_DIR, 'poe2-1_0-builds.json') },
  ];

  const allBuilds = [];
  for (const { game, filePath } of files) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing fixture file: ${filePath}`);
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (parsed.game !== game) {
      throw new Error(`Fixture ${filePath} has game="${parsed.game}", expected "${game}"`);
    }
    if (!Array.isArray(parsed.builds) || parsed.builds.length === 0) {
      throw new Error(`Fixture ${filePath} contains no builds`);
    }
    if (typeof parsed.collectedAt !== 'string' || parsed.collectedAt.trim().length === 0) {
      throw new Error(`Fixture ${filePath} is missing a valid collectedAt string`);
    }
    const seenIds = new Set();
    for (const entry of parsed.builds) {
      const requiredStrings = ['id', 'title', 'sourceUrl', 'className', 'ascendancyName', 'mainSkill', 'pobCode'];
      for (const field of requiredStrings) {
        if (typeof entry[field] !== 'string' || entry[field].trim().length === 0) {
          throw new Error(`Fixture ${filePath}: build ${entry.id ?? '<no id>'} has invalid "${field}"`);
        }
      }
      if (seenIds.has(entry.id)) {
        throw new Error(`Fixture ${filePath}: duplicate build id "${entry.id}"`);
      }
      seenIds.add(entry.id);
      if (!Number.isInteger(entry.level) || entry.level < 1 || entry.level > 100) {
        throw new Error(`Fixture ${filePath}: build ${entry.id} has invalid level ${entry.level}`);
      }
      const expected = entry.expected;
      if (!expected || typeof expected !== 'object') {
        throw new Error(`Fixture ${filePath}: build ${entry.id} is missing expected thresholds`);
      }
      for (const field of ['minAllocatedNodes', 'minItems', 'minSkills']) {
        if (!Number.isInteger(expected[field]) || expected[field] < 0) {
          throw new Error(
            `Fixture ${filePath}: build ${entry.id} expected.${field} must be a non-negative integer`,
          );
        }
      }
      for (const field of ['expectPositiveDps', 'expectPositiveEhp']) {
        if (typeof expected[field] !== 'boolean') {
          throw new Error(`Fixture ${filePath}: build ${entry.id} expected.${field} must be boolean`);
        }
      }
      allBuilds.push({
        ...entry,
        game,
        league: parsed.league || '',
      });
    }
  }

  // Also load live CN PoE 1 & PoE 2 share-link E2E cases (poe.ninja / maxroll.gg / WeGame)
  const cnLinksPath = path.join(FIXTURES_DIR, 'cn-share-links.json');
  if (process.env.SKIP_LIVE_CN_E2E !== '1' && fs.existsSync(cnLinksPath)) {
    const parsed = JSON.parse(fs.readFileSync(cnLinksPath, 'utf-8'));
    if (!Array.isArray(parsed.builds)) {
      throw new Error(`Fixture ${cnLinksPath} must contain a builds array`);
    }
    const seenIds = new Set(allBuilds.map((b) => b.id));
    for (const entry of parsed.builds) {
      for (const field of ['id', 'game', 'title', 'importUrl', 'className', 'ascendancyName']) {
        if (typeof entry[field] !== 'string' || entry[field].trim().length === 0) {
          throw new Error(`Fixture ${cnLinksPath}: build ${entry.id ?? '<no id>'} has invalid "${field}"`);
        }
      }
      if (entry.game !== 'poe1' && entry.game !== 'poe2') {
        throw new Error(`Fixture ${cnLinksPath}: build ${entry.id} has invalid game "${entry.game}"`);
      }
      if (seenIds.has(entry.id)) {
        throw new Error(`Fixture ${cnLinksPath}: duplicate build id "${entry.id}"`);
      }
      seenIds.add(entry.id);
      allBuilds.push({
        ...entry,
        league: 'CN',
      });
    }
  }

  return allBuilds;
}

class CdpClient {
  constructor(wsUrl, browserContextId) {
    this.wsUrl = wsUrl;
    this.browserContextId = browserContextId;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect(signal) {
    activeCdpClients.add(this);
    const connectSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      : AbortSignal.timeout(10_000);
    if (connectSignal.aborted) {
      this.close();
      throw connectSignal.reason instanceof Error
        ? connectSignal.reason
        : new Error('CDP WebSocket connect aborted');
    }
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const onAbort = () => {
        this.close();
        reject(
          connectSignal.reason instanceof Error
            ? connectSignal.reason
            : new Error('CDP WebSocket connect aborted'),
        );
      };
      connectSignal.addEventListener('abort', onAbort, { once: true });
      const cleanupAbort = () => connectSignal.removeEventListener('abort', onAbort);
      ws.addEventListener(
        'open',
        () => {
          cleanupAbort();
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        'error',
        (err) => {
          cleanupAbort();
          reject(new Error(`CDP WebSocket error: ${err.message || err}`));
        },
        { once: true },
      );
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          } else {
            res(msg.result);
          }
          return;
        }
        if (msg.method) {
          const handlers = this.listeners.get(msg.method);
          if (handlers) {
            for (const handler of handlers) {
              handler(msg.params || {});
            }
          }
        }
      });
      ws.addEventListener('close', () => {
        cleanupAbort();
        activeCdpClients.delete(this);
        for (const { reject: rej } of this.pending.values()) {
          rej(new Error('CDP WebSocket closed'));
        }
        this.pending.clear();
      });
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, new Set());
    }
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  send(method, params = {}) {
    if (method === 'Browser.grantPermissions' && this.browserContextId && !params.browserContextId) {
      params = { ...params, browserContextId: this.browserContextId };
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Cannot send ${method}: CDP socket is not open`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Unknown evaluation exception';
      throw new Error(`Runtime.evaluate exception: ${desc}`);
    }
    return res.result?.value;
  }

  close() {
    activeCdpClients.delete(this);
    if (this.ws && this.ws.readyState < WebSocket.CLOSING) {
      try {
        this.ws.close();
      } catch {
        // ignore close races during teardown
      }
    }
    for (const { reject: rej } of this.pending.values()) {
      rej(new Error('CDP WebSocket closed'));
    }
    this.pending.clear();
  }
}

const activeCdpClients = new Set();

export function createBrowserClientTracker({
  fetchImpl = fetch,
  ClientClass = CdpClient,
  rmSyncImpl = fs.rmSync,
  exitWaitMs = 1500,
  externalClients = activeCdpClients,
} = {}) {
  let abortController = new AbortController();
  const browserClients = new Map();
  const targetContexts = new Map();
  const trackedClients = new Set();

  const getBrowserClient = (port) => {
    if (!browserClients.has(port)) {
      const signal = abortController.signal;
      const initPromise = (async () => {
        const res = await fetchImpl(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
        });
        if (!res.ok) throw new Error(`Failed to discover browser CDP endpoint: HTTP ${res.status}`);
        const { webSocketDebuggerUrl } = await res.json();
        const client = new ClientClass(webSocketDebuggerUrl);
        trackedClients.add(client);
        try {
          await client.connect(signal);
          return client;
        } catch (error) {
          trackedClients.delete(client);
          client.close();
          throw error;
        }
      })();
      initPromise.catch(() => {
        if (browserClients.get(port) === initPromise) {
          browserClients.delete(port);
        }
      });
      browserClients.set(port, initPromise);
    }
    return browserClients.get(port);
  };

  const retireWorker = async (worker) => {
    if (!worker) return;
    const pendingClient = browserClients.get(worker.port);
    browserClients.delete(worker.port);
    if (pendingClient) {
      await pendingClient
        .then((client) => {
          trackedClients.delete(client);
          try {
            client.close();
          } catch {
            // ignore
          }
        })
        .catch(() => {});
    }
    const proc = worker.proc;
    if (proc) {
      proc.stderr?.removeAllListeners?.();
      proc.stderr?.destroy?.();
      if (proc.exitCode === null && proc.signalCode === null) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, exitWaitMs);
          timer.unref?.();
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          proc.once('exit', done);
          proc.once('error', done);
          try {
            if (!proc.kill('SIGKILL')) done();
          } catch {
            done();
          }
        });
      }
      proc.unref?.();
    }
    if (worker.userDataDir) {
      try {
        rmSyncImpl(worker.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // ignore
      }
    }
  };

  const cleanup = async (workers = []) => {
    abortController.abort(new Error('E2E runner shutting down'));
    for (const pending of browserClients.values()) {
      pending.catch(() => {});
    }
    browserClients.clear();
    targetContexts.clear();
    for (const client of [...trackedClients]) {
      trackedClients.delete(client);
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    if (externalClients) {
      for (const client of [...externalClients]) {
        externalClients.delete(client);
        try {
          client.close();
        } catch {
          // ignore
        }
      }
    }
    await Promise.all(workers.map(retireWorker));
  };

  const reset = () => {
    abortController = new AbortController();
    browserClients.clear();
    targetContexts.clear();
    trackedClients.clear();
  };

  return {
    get signal() {
      return abortController.signal;
    },
    browserClients,
    targetContexts,
    trackedClients,
    getBrowserClient,
    retireWorker,
    cleanup,
    reset,
  };
}

const SAFE_CACHED_RESPONSE_HEADERS = new Set([
  'content-type',
  'cache-control',
  'access-control-allow-origin',
  'etag',
  'last-modified',
]);

export function createStaticAssetCache({
  baseUrl,
  fetchImpl = fetch,
  maxBytes = 192 * 1024 * 1024,
} = {}) {
  const normalizedBase = String(baseUrl || '').replace(/\/+$/, '');
  const allowedPrefixes = [`${normalizedBase}/assets/`, `${normalizedBase}/data/`];
  const entries = new Map();
  const inflight = new Map();
  let totalBytes = 0;
  let hits = 0;
  let misses = 0;
  let bytesSaved = 0;

  const isCacheableUrl = (url) => typeof url === 'string' && allowedPrefixes.some(prefix => url.startsWith(prefix));

  const storeEntry = (url, entry) => {
    if (entry.byteLength > maxBytes / 2) return;
    if (entries.has(url)) {
      totalBytes -= entries.get(url).byteLength;
      entries.delete(url);
    }
    while (totalBytes + entry.byteLength > maxBytes && entries.size > 0) {
      const oldestKey = entries.keys().next().value;
      const oldest = entries.get(oldestKey);
      totalBytes -= oldest.byteLength;
      entries.delete(oldestKey);
    }
    entries.set(url, entry);
    totalBytes += entry.byteLength;
  };

  const fetchAsset = async (url) => {
    if (entries.has(url)) {
      const hit = entries.get(url);
      entries.delete(url);
      entries.set(url, hit);
      hits++;
      bytesSaved += hit.byteLength;
      return { hit: true, entry: hit };
    }
    let pending = inflight.get(url);
    if (!pending) {
      misses++;
      pending = (async () => {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
        const buf = Buffer.from(await res.arrayBuffer());
        const headers = [];
        if (typeof res.headers?.forEach === 'function') {
          res.headers.forEach((value, name) => {
            if (SAFE_CACHED_RESPONSE_HEADERS.has(String(name).toLowerCase())) {
              headers.push({ name: String(name), value: String(value) });
            }
          });
        }
        if (!headers.some(h => h.name.toLowerCase() === 'content-type')) {
          headers.push({ name: 'Content-Type', value: 'application/octet-stream' });
        }
        const entry = {
          status: res.status,
          headers,
          bodyBase64: buf.toString('base64'),
          byteLength: buf.byteLength,
        };
        if (res.status === 200) {
          storeEntry(url, entry);
        }
        return entry;
      })();
      inflight.set(url, pending);
      pending.finally(() => {
        if (inflight.get(url) === pending) inflight.delete(url);
      }).catch(() => {});
    } else {
      const shared = await pending;
      if (shared.status === 200) {
        hits++;
        bytesSaved += shared.byteLength;
      }
      return { hit: true, entry: shared };
    }
    const entry = await pending;
    return { hit: false, entry };
  };

  const attachToBrowser = async (browser) => {
    browser.on('Fetch.requestPaused', (event) => {
      void (async () => {
        const req = event?.request;
        const requestId = event?.requestId;
        if (!requestId) return;
        const hasRange = Boolean(req?.headers?.Range || req?.headers?.range);
        if (!req || req.method !== 'GET' || hasRange || !isCacheableUrl(req.url)) {
          await browser.send('Fetch.continueRequest', { requestId }).catch(() => {});
          return;
        }
        try {
          const { entry } = await fetchAsset(req.url);
          await browser.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: entry.status,
            responseHeaders: entry.headers,
            body: entry.bodyBase64,
          }).catch(() => {});
        } catch {
          await browser.send('Fetch.continueRequest', { requestId }).catch(() => {});
        }
      })();
    });
    await browser.send('Fetch.enable', {
      patterns: [
        { urlPattern: `${normalizedBase}/assets/*`, requestStage: 'Request' },
        { urlPattern: `${normalizedBase}/data/*`, requestStage: 'Request' },
      ],
    });
  };

  return {
    attachToBrowser,
    fetchAsset,
    get stats() {
      return {
        hits,
        misses,
        cachedCount: entries.size,
        cachedBytes: totalBytes,
        bytesSaved,
      };
    },
  };
}

export function createBrowserLeasePool({
  maxTasksPerBrowser = 45,
  launchBrowser,
  retireBrowser,
}) {
  if (!Number.isSafeInteger(maxTasksPerBrowser) || maxTasksPerBrowser < 1) {
    throw new Error('maxTasksPerBrowser must be a positive integer');
  }
  const activeWorkers = new Set();
  let current = null;
  let bootPromise = null;
  let generationSeq = 0;
  let closed = false;

  const retireEntry = async (entry) => {
    if (!entry || entry.retiring) return;
    entry.retiring = true;
    activeWorkers.delete(entry.worker);
    await retireBrowser(entry.worker).catch(() => {});
  };

  async function ensureActiveBrowser() {
    if (closed) throw new Error('Browser lease pool is closed');
    if (current && !current.draining && current.assignedTasks < maxTasksPerBrowser) {
      return current;
    }
    if (current && !current.draining) {
      current.draining = true;
      if (current.activeLeases === 0) {
        void retireEntry(current);
      }
    }
    if (!bootPromise) {
      const gen = ++generationSeq;
      const pending = (async () => {
        const worker = await launchBrowser(gen);
        const entry = {
          generation: gen,
          worker,
          assignedTasks: 0,
          activeLeases: 0,
          draining: false,
          retiring: false,
        };
        activeWorkers.add(worker);
        if (!closed) {
          current = entry;
        } else {
          entry.draining = true;
          await retireEntry(entry);
          throw new Error('Browser lease pool closed during startup');
        }
        return entry;
      })();
      bootPromise = pending;
      pending.finally(() => {
        if (bootPromise === pending) bootPromise = null;
      }).catch(() => {});
    }
    const booted = await bootPromise;
    if (booted.draining || booted.assignedTasks >= maxTasksPerBrowser) {
      return ensureActiveBrowser();
    }
    return booted;
  }

  async function acquire() {
    const entry = await ensureActiveBrowser();
    entry.assignedTasks++;
    entry.activeLeases++;
    if (entry.assignedTasks >= maxTasksPerBrowser && !entry.draining) {
      entry.draining = true;
    }
    let released = false;
    return {
      port: entry.worker.port,
      generation: entry.generation,
      async release() {
        if (released) return;
        released = true;
        entry.activeLeases--;
        if (entry.draining && entry.activeLeases === 0 && !closed) {
          await retireEntry(entry);
        }
      },
    };
  }

  async function closeAll() {
    closed = true;
    if (bootPromise) {
      await bootPromise.catch(() => {});
    }
  }

  return {
    acquire,
    closeAll,
    get workers() {
      return [...activeWorkers];
    },
    get generationsLaunched() {
      return generationSeq;
    },
  };
}

async function launchHeadlessChrome(chromeBin, port, userDataDir, registerProcess, rendererLimit = 6) {
  const args = [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    `--renderer-process-limit=${Math.max(4, rendererLimit)}`,
    '--js-flags=--max-old-space-size=768',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--no-sandbox',
    '--window-size=1440,860',
    'about:blank',
  ];

  const proc = spawn(chromeBin, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  registerProcess(proc);
  let spawnError;
  proc.once('error', error => { spawnError = error; });

  let stderrBuf = '';
  proc.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf-8');
    if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
  });

  const versionUrl = `http://127.0.0.1:${port}/json/version`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (proc.exitCode !== null) {
      throw new Error(`Chrome exited prematurely (code ${proc.exitCode}): ${stderrBuf.trim()}`);
    }
    try {
      const res = await fetch(versionUrl);
      if (res.ok) {
        return proc;
      }
    } catch {
      // Chrome still booting
    }
    await sleep(150);
  }
  proc.kill('SIGKILL');
  throw new Error(`Timed out waiting for Chrome DevTools on port ${port}: ${stderrBuf.trim()}`);
}

const defaultBrowserTracker = createBrowserClientTracker();
const targetContexts = defaultBrowserTracker.targetContexts;

async function getBrowserClient(port) {
  return defaultBrowserTracker.getBrowserClient(port);
}

async function createPageTarget(port) {
  const browser = await getBrowserClient(port);
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true });
  try {
    const { targetId } = await browser.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
      newWindow: true,
    });
    targetContexts.set(targetId, browserContextId);
    return { id: targetId, browserContextId, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}` };
  } catch (error) {
    await browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    throw error;
  }
}

async function closePageTarget(port, targetOrId) {
  const targetId = typeof targetOrId === 'string' ? targetOrId : targetOrId.id;
  const browserContextId = targetContexts.get(targetId) ?? targetOrId.browserContextId;
  try {
    const browser = await getBrowserClient(port);
    await browser.send('Target.closeTarget', { targetId }).catch(() => {});
    if (browserContextId) await browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  } catch {
    // Chrome shutdown also disposes all its contexts.
  } finally {
    targetContexts.delete(targetId);
  }
}

function getExpectedZhNames(entry) {
  const mapRoot = entry.locale === 'zh-TW' ? CLASS_ZH_TW_MAP : CLASS_ZH_MAP;
  const table = mapRoot[entry.game] || {};
  const expectedClassZh = table[entry.className] || null;
  const expectedAscZh =
    entry.ascendancyName && entry.ascendancyName !== 'None'
      ? table[entry.ascendancyName] || null
      : null;
  return { expectedClassZh, expectedAscZh };
}

function inspectTextForLeaks(text, contextLabel) {
  const issues = [];
  for (const { name, re } of BAD_TEXT_PATTERNS) {
    const match = text.match(re);
    if (match) {
      issues.push(`${contextLabel}: found forbidden token "${match[0]}" (${name})`);
    }
  }
  const spiritDiagPatterns = [
    /已保留精魂\s+(\d+)\s+超[出過]上限\s+(\d+)/g,
    /Reserved\s+(\d+)\s+Spirit\s+out\s+of\s+(\d+)/gi,
  ];
  for (const re of spiritDiagPatterns) {
    for (const match of text.matchAll(re)) {
      const reserved = Number(match[1]);
      const cap = Number(match[2]);
      if (!(reserved > cap)) {
        issues.push(
          `${contextLabel}: contradictory over-reserved Spirit diagnostic "${match[0]}" (reserved=${reserved} must exceed cap=${cap})`,
        );
      }
    }
  }
  return issues;
}

async function verifyBuildInViewport(port, entry, viewport) {
  const target = await createPageTarget(port);
  const cdp = new CdpClient(target.webSocketDebuggerUrl, target.browserContextId);
  const pageErrors = [];
  const consoleErrors = [];
  const issues = [];

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.mobile ? 2 : 1,
      mobile: viewport.mobile,
    });
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await cdp.send('Page.bringToFront').catch(() => {});

    cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails || {};
      const msg =
        details.exception?.description ||
        details.exception?.value ||
        details.text ||
        'Uncaught page exception';
      pageErrors.push(String(msg));
    });

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || [])
          .map((arg) => arg.description ?? arg.value ?? arg.type)
          .join(' ');
        consoleErrors.push(text || 'console.error');
      }
    });

    cdp.on('Log.entryAdded', (params) => {
      if (params.entry?.level === 'error') {
        consoleErrors.push(params.entry.text || 'browser log error');
      }
    });

    const targetLocale = entry.locale === 'zh-TW' ? 'zh-TW' : 'zh-CN';
    const requiredTabs = targetLocale === 'zh-TW' ? REQUIRED_ZH_TW_TABS : REQUIRED_ZH_TABS;
    const toastPrefix = targetLocale === 'zh-TW' ? '已從分享連結載入：' : '已从分享链接加载：';
    const { expectedClassZh, expectedAscZh } = getExpectedZhNames(entry);
    const targetUrl = entry.importUrl
      ? entry.unencodedImport
        ? `${BASE_URL}/?lang=${targetLocale}&import=${entry.importUrl.trim()}`
        : `${BASE_URL}/?lang=${targetLocale}&import=${encodeURIComponent(entry.importUrl.trim())}`
      : `${BASE_URL}/?lang=${targetLocale}#pob=${entry.pobCode.trim()}`;

    await cdp.send('Page.navigate', { url: targetUrl });

    // Poll until React has mounted, switched locale, and finished importing the build
    const startedAt = Date.now();
    const timeoutMs = entry.importUrl ? Math.max(BUILD_TIMEOUT_MS, 30_000) : BUILD_TIMEOUT_MS;
    const deadline = startedAt + timeoutMs;
    let loadedSnapshot = null;
    let poll = 0;

    while (Date.now() < deadline) {
      const snapshot = await cdp.evaluate(`(() => {
        const bodyText = document.body ? document.body.innerText || '' : '';
        const hasTabs = ${JSON.stringify(requiredTabs)}.every((t) => bodyText.includes(t));
        const hasToast = bodyText.includes(${JSON.stringify(toastPrefix)});
        const header = document.querySelector('header');
        const selects = header
          ? Array.from(
              header.querySelectorAll(
                'select, [role="combobox"][data-testid="topbar-class-select"], [role="combobox"][data-testid="topbar-ascendancy-select"]',
              ),
            )
          : [];
        const visibleSelects = selects.filter((el) => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && el.offsetParent !== null;
        });
        const selectedOptionTexts = visibleSelects.map((sel) =>
          sel.tagName === 'SELECT'
            ? (sel.options[sel.selectedIndex]?.text?.trim() || '')
            : (sel.textContent?.trim() || ''),
        );
        const mobileHeaderBtn = header ? header.querySelector('.md\\\\:hidden button') : null;
        const mobileHeaderText = mobileHeaderBtn ? (mobileHeaderBtn.textContent || '').trim() : '';
        const levelInput = header ? header.querySelector('input[type="number"]') : null;
        const levelVal = levelInput ? Number(levelInput.value) : null;
        return {
          readyState: document.readyState,
          lang: document.documentElement?.lang || '',
          hasTabs,
          hasToast,
          bodyText,
          selectedOptionTexts,
          mobileHeaderText,
          levelVal,
          scrollWidth: document.documentElement?.scrollWidth ?? 0,
          clientWidth: document.documentElement?.clientWidth ?? 0,
          bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
          innerWidth: window.innerWidth,
          stateBuildId: window.__WEBPOB_STATE__?.()?.build?.id || '',
          calcReady: Boolean(window.__WEBPOB_STATE__?.()?.calcReady),
        };
      })()`);

      if (snapshot && snapshot.readyState === 'complete' && snapshot.hasTabs) {
        const matchesExpectedClass = viewport.mobile
          ? (expectedAscZh && snapshot.mobileHeaderText.includes(expectedAscZh)) ||
            (expectedClassZh && snapshot.mobileHeaderText.includes(expectedClassZh))
          : (!expectedClassZh || snapshot.selectedOptionTexts.includes(expectedClassZh)) &&
            (!expectedAscZh || snapshot.selectedOptionTexts.includes(expectedAscZh));

        // Prefer the explicit #pob import toast; fall back to class match only after 5s in case toast faded
        const importedBuild = snapshot.stateBuildId && !['sample-poe1-arc', 'sample-poe2-spark'].includes(snapshot.stateBuildId);
        if (importedBuild && snapshot.calcReady && (snapshot.hasToast || (Date.now() - startedAt >= 5000 && matchesExpectedClass))) {
          // The import toast can precede the worker result on a remote deployment.
          // Keep numerical failures in the report if calculation never becomes ready.
          try {
            await settledCalcSnapshot(cdp);
          } catch (error) {
            issues.push(`Imported build calculation: ${error instanceof Error ? error.message : error}`);
          }
          loadedSnapshot = await cdp.evaluate(`(() => {
            const bodyText = document.body ? document.body.innerText || '' : '';
            const header = document.querySelector('header');
            const selects = header
              ? Array.from(
                  header.querySelectorAll(
                    'select, [role="combobox"][data-testid="topbar-class-select"], [role="combobox"][data-testid="topbar-ascendancy-select"]',
                  ),
                )
              : [];
            const visibleSelects = selects.filter((el) => {
              const style = window.getComputedStyle(el);
              return style.display !== 'none' && el.offsetParent !== null;
            });
            const selectedOptionTexts = visibleSelects.map((sel) =>
              sel.tagName === 'SELECT'
                ? (sel.options[sel.selectedIndex]?.text?.trim() || '')
                : (sel.textContent?.trim() || ''),
            );
            const mobileHeaderBtn = header ? header.querySelector('.md\\\\:hidden button') : null;
            const mobileHeaderText = mobileHeaderBtn ? (mobileHeaderBtn.textContent || '').trim() : '';
            const desktopStarBtn = header ? header.querySelector('[data-testid="github-star-button"]') : null;
            const desktopStarHref =
              desktopStarBtn && desktopStarBtn.offsetParent !== null
                ? desktopStarBtn.getAttribute('href') || ''
                : '';
            const state = typeof window.__WEBPOB_STATE__ === 'function' ? window.__WEBPOB_STATE__() : null;
            const treeMetrics = window.__WEBPOB_TREE_METRICS__ || null;
            const clusterMetrics = window.__WEBPOB_CLUSTER_METRICS__ || null;
            let persistedTree = null;
            try {
              const rawPersisted = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}');
              const t = rawPersisted?.build?.tree;
              if (t && typeof t === 'object') {
                persistedTree = {
                  treeVersion: t.treeVersion ?? null,
                  masteryEffects: t.masteryEffects ?? {},
                  nodeOverrides: t.nodeOverrides ?? {},
                };
              }
            } catch {}
            return {
              lang: document.documentElement?.lang || '',
              bodyText,
              selectedOptionTexts,
              mobileHeaderText,
              desktopStarHref,
              state,
              persistedTree,
              treeMetrics,
              clusterMetrics,
              scrollWidth: document.documentElement?.scrollWidth ?? 0,
              clientWidth: document.documentElement?.clientWidth ?? 0,
              bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
              innerWidth: window.innerWidth,
            };
          })()`);
          break;
        }
      }
      await sleep(pollingDelay(poll++));
    }

    if (!loadedSnapshot) {
      issues.push(
        `Timed out (${timeoutMs}ms) waiting for build to load from ${entry.importUrl ? '?import URL' : '#pob URL'}`,
      );
      return { passed: false, issues, pageErrors, consoleErrors };
    }

    // 0. Document language should reflect the requested locale (zh-CN or zh-TW)
    if ((loadedSnapshot.lang || '').toLowerCase() !== targetLocale.toLowerCase()) {
      issues.push(`Expected document.lang to be ${targetLocale}, got "${loadedSnapshot.lang || ''}"`);
    }

    // 0b. Deep functional & numeric integrity assertions against live app state
    const appState = loadedSnapshot.state;
    if (appState?.experiments?.['tree-compare'] !== true) issues.push('Tree comparison must be enabled by default');
    if (await cdp.evaluate("document.querySelectorAll('[data-testid=active-experiments-badge]').length") !== 0)
      issues.push('Graduated tree comparison triggered the Beta badge');
    if (!appState || !appState.build || !appState.calc) {
      issues.push('Live app state getter window.__WEBPOB_STATE__ returned null');
    } else {
      // Exact game mode check (catches PoE 2 -> PoE 1 mis-import regressions immediately!)
      if (appState.build.game !== entry.game) {
        issues.push(`Game mode mismatch: expected "${entry.game}", got "${appState.build.game}"`);
      }
      if (viewport.mobile) {
        const expectedBadge = entry.game === 'poe2' ? 'PoE2' : 'PoE1';
        if (!loadedSnapshot.mobileHeaderText.includes(expectedBadge)) {
          issues.push(`Mobile header badge expected "${expectedBadge}", got "${loadedSnapshot.mobileHeaderText}"`);
        }
      } else if (loadedSnapshot.desktopStarHref !== 'https://github.com/zhnpeng/WebPoB') {
        issues.push(
          `Desktop TopBar GitHub Star button expected href "https://github.com/zhnpeng/WebPoB", got "${loadedSnapshot.desktopStarHref}"`,
        );
      }
      // Exact class & ascendancy IDs
      if (entry.className && appState.build.classId.toLowerCase() !== entry.className.toLowerCase()) {
        issues.push(`Build classId mismatch: expected "${entry.className}", got "${appState.build.classId}"`);
      }
      if (
        entry.ascendancyName &&
        entry.ascendancyName !== 'None' &&
        appState.build.ascendancyId.toLowerCase() !== entry.ascendancyName.toLowerCase()
      ) {
        issues.push(
          `Build ascendancyId mismatch: expected "${entry.ascendancyName}", got "${appState.build.ascendancyId}"`,
        );
      }
      // Real build hydration thresholds (passives, equipped gear, skills)
      const exp = entry.expected || {};
      const minNodes = typeof exp.minAllocatedNodes === 'number' ? exp.minAllocatedNodes : 30;
      const minItems = typeof exp.minItems === 'number' ? exp.minItems : 4;
      const minEquippedItems = typeof exp.minEquippedItems === 'number' ? exp.minEquippedItems : 5;
      const minSkills = typeof exp.minSkills === 'number' ? exp.minSkills : 1;
      if (appState.build.allocatedNodeCount < minNodes) {
        issues.push(
          `Allocated passive nodes too low: got ${appState.build.allocatedNodeCount}, expected >= ${minNodes}`,
        );
      }
      if (appState.build.itemCount < minItems) {
        issues.push(
          `Parsed item count too low: got ${appState.build.itemCount}, expected >= ${minItems}`,
        );
      }
      if (appState.build.equippedCount < minEquippedItems) {
        issues.push(
          `Equipped item count too low: got ${appState.build.equippedCount}, expected >= ${minEquippedItems}`,
        );
      }
      if (appState.build.skillGroupCount < minSkills) {
        issues.push(
          `Skill group count too low: got ${appState.build.skillGroupCount}, expected >= ${minSkills}`,
        );
      }
      if (typeof exp.requireTreeVersion === 'string') {
        const actualTreeVersion = loadedSnapshot.persistedTree?.treeVersion ?? appState.build.treeVersion ?? null;
        if (actualTreeVersion !== exp.requireTreeVersion) {
          issues.push(`Expected treeVersion "${exp.requireTreeVersion}", got "${actualTreeVersion ?? ''}"`);
        }
      }
      if (Array.isArray(exp.requireNodeIds)) {
        const nodeSet = new Set(appState.build.allocatedNodeIds || []);
        for (const reqId of exp.requireNodeIds) {
          if (!nodeSet.has(reqId)) {
            issues.push(`Expected required passive/ascendancy node #${reqId} to be allocated`);
          }
        }
      }
      if (exp.requireMasteryEffects && typeof exp.requireMasteryEffects === 'object') {
        const masteryEffects = loadedSnapshot.persistedTree?.masteryEffects ?? {};
        const nodeOverrides = loadedSnapshot.persistedTree?.nodeOverrides ?? {};
        for (const [nodeId, expectedEffectId] of Object.entries(exp.requireMasteryEffects)) {
          const actualEffectId = masteryEffects[nodeId];
          if (String(actualEffectId ?? '') !== String(expectedEffectId)) {
            issues.push(
              `Expected masteryEffects[${nodeId}] === "${expectedEffectId}", got "${actualEffectId ?? ''}"`,
            );
          }
          if (nodeOverrides[nodeId] !== undefined) {
            issues.push(`Expected no redundant nodeOverrides[${nodeId}] when masteryEffects[${nodeId}] is resolved`);
          }
        }
      }
      if (Array.isArray(exp.requireSocketedJewelNodes)) {
        const socketedJewels = appState.build.socketedJewels || {};
        for (const socketNodeId of exp.requireSocketedJewelNodes) {
          if (!socketedJewels[socketNodeId]) {
            issues.push(`Expected jewel socket node #${socketNodeId} to have a socketed jewel`);
          }
        }
      }
      // Numeric calculation sanity (DPS, EHP, Life/ES, Spirit)
      const effectiveDps = appState.calc.fullDps ?? appState.calc.totalDps;
      if (!Number.isFinite(effectiveDps) || (exp.expectPositiveDps !== false && effectiveDps <= 0)) {
        issues.push(`Expected positive finite DPS, got ${effectiveDps}`);
      }
      if (!Number.isFinite(appState.calc.effectiveHitPool) || (exp.expectPositiveEhp !== false && appState.calc.effectiveHitPool <= 0)) {
        issues.push(`Expected positive finite EHP, got ${appState.calc.effectiveHitPool}`);
      }
      if ((appState.calc.life ?? 0) <= 0 && (appState.calc.energyShield ?? 0) <= 0) {
        issues.push(`Expected Life > 0 or ES > 0, got life=${appState.calc.life}, es=${appState.calc.energyShield}`);
      }
      if (typeof exp.minSpirit === 'number') {
        if ((appState.calc.spirit ?? 0) < exp.minSpirit) {
          issues.push(`Expected Spirit >= ${exp.minSpirit}, got ${appState.calc.spirit}`);
        }
        if (!exp.allowOverReservedSpirit && (appState.calc.spiritUnreserved ?? -1) < 0) {
          issues.push(`Expected non-negative unreserved Spirit, got ${appState.calc.spiritUnreserved}`);
        }
      }
      if (typeof exp.exactSpiritUnreserved === 'number' && appState.calc.spiritUnreserved !== exp.exactSpiritUnreserved) {
        issues.push(`Expected unreserved Spirit to be ${exp.exactSpiritUnreserved}, got ${appState.calc.spiritUnreserved}`);
      }
      if (exp.exactResists && typeof exp.exactResists === 'object') {
        const resMap = {
          fire: appState.calc.fireResist,
          cold: appState.calc.coldResist,
          lightning: appState.calc.lightningResist,
          chaos: appState.calc.chaosResist,
        };
        for (const [el, expectedVal] of Object.entries(exp.exactResists)) {
          if (typeof expectedVal === 'number' && resMap[el] !== expectedVal) {
            issues.push(`Expected ${el} resistance to be ${expectedVal}%, got ${resMap[el]}%`);
          }
        }
      }
      // Visible passive tree coordinate-overlap guard (PoE 1 Bloodline unfolding + PoE 2 class-option shadow dedup)
      if (loadedSnapshot.treeMetrics) {
        if (loadedSnapshot.treeMetrics.duplicateVisibleCoordCount !== 0) {
          issues.push(
            `${entry.game.toUpperCase()} visible passive tree has overlapping same-coordinate nodes: duplicateVisibleCoordCount=${loadedSnapshot.treeMetrics.duplicateVisibleCoordCount} (expected 0)`,
          );
        }
      }
      // PoE 2 ascendancy medallion projection drift & class-option shadow overlap guard (Issues #4/#5):
      // every ascendancy node must sit inside the center medallion (r <= 1550), and zero visible nodes may share (x, y).
      if (entry.game === 'poe2') {
        const tm = loadedSnapshot.treeMetrics;
        if (!tm) {
          issues.push('Expected window.__WEBPOB_TREE_METRICS__ to be populated on PoE 2 PassiveTreeCanvas');
        } else {
          if (entry.ascendancyName && entry.ascendancyName !== 'None') {
            if (tm.ascNodeCount <= 0) {
              issues.push(`Expected PoE 2 ascendancy nodes to render in medallion, got ascNodeCount=${tm.ascNodeCount ?? 0}`);
            } else if (tm.ascMaxProjectedRadius > 1550) {
              issues.push(
                `PoE 2 ascendancy nodes drifted outside center medallion: maxRadius=${tm.ascMaxProjectedRadius} (expected <= 1550)`,
              );
            }
          }
          if (tm.duplicateVisibleCoordCount !== 0) {
            issues.push(
              `PoE 2 visible passive tree has overlapping same-coordinate nodes: duplicateVisibleCoordCount=${tm.duplicateVisibleCoordCount} (expected 0)`,
            );
          }
        }
        if (entry.id === 'poe2-stormweaver-spark' || entry.id === 'poe2-oracle-spell-totem' || entry.id === 'poe2-bloodmage-crit-detonate-dead') {
          const switchProbe = await cdp.evaluate(`(() => {
            const tm = window.__WEBPOB_TREE_METRICS__;
            if (!tm || typeof tm.getVisibleNodeInfo !== 'function') return null;
            return {
              n5777: tm.getVisibleNodeInfo(5777),
              s54594: tm.getVisibleNodeInfo(54594),
              n1755: tm.getVisibleNodeInfo(1755),
              s31707: tm.getVisibleNodeInfo(31707),
            };
          })()`);
          if (!switchProbe) {
            issues.push('Missing getVisibleNodeInfo probe on PoE 2 tree metrics');
          } else {
            if (switchProbe.s54594 !== null || switchProbe.s31707 !== null) {
              issues.push(`PoE 2 class-option shadow nodes leaked into visible canvas: ${JSON.stringify({ s54594: switchProbe.s54594, s31707: switchProbe.s31707 })}`);
            }
            if (entry.id === 'poe2-stormweaver-spark' && switchProbe.n5777?.en !== 'Deadly Swarm') {
              issues.push(`Expected Stormweaver node #5777 to display "Deadly Swarm", got ${JSON.stringify(switchProbe.n5777)}`);
            }
            if (entry.id === 'poe2-oracle-spell-totem') {
              if (switchProbe.n5777?.en !== 'Natural Essence') {
                issues.push(`Expected Druid node #5777 to display "Natural Essence", got ${JSON.stringify(switchProbe.n5777)}`);
              } else if ((switchProbe.n5777.statsZh || []).some((s) => s.includes('该装备'))) {
                issues.push(`Druid node #5777 statsZh still contains mislabeled local prefix: ${JSON.stringify(switchProbe.n5777.statsZh)}`);
              }
            }
            if (entry.id === 'poe2-bloodmage-crit-detonate-dead' && switchProbe.n1755?.en !== 'Spell and Minion Damage') {
              issues.push(`Expected Witch node #1755 to display "Spell and Minion Damage", got ${JSON.stringify(switchProbe.n1755)}`);
            }
          }
        }
      }
      // PoE 1 Canvas Cluster Jewel geometry & child socket binding invariants guard
      if (entry.game === 'poe1') {
        const cm = loadedSnapshot.clusterMetrics;
        if (!cm) {
          issues.push('Expected window.__WEBPOB_CLUSTER_METRICS__ to be populated on PoE 1 PassiveTreeCanvas');
        } else if (!cm.invariantsOk) {
          issues.push(
            `PoE 1 cluster canvas invariants failed: radiusRatioValid=${cm.radiusRatioValid}, leakedProxies=[${(cm.leakedStaticProxyIds || []).join(',')}], overlaps=${(cm.overlappingNodePairs || []).length}, clearanceOk=${cm.parentChildCenterClearanceOk}, missingChildBindings=[${(cm.missingChildSocketBindings || []).join(',')}]`,
          );
        } else if (entry.id === 'poe1-assassin-winter-orb') {
          if (
            (cm.bySize?.Large ?? 0) < 1 ||
            (cm.bySize?.Medium ?? 0) < 2 ||
            (cm.occupiedSynthesizedSocketIds?.length ?? 0) < 2
          ) {
            issues.push(
              `Expected poe1-assassin-winter-orb to synthesize >=1 Large, >=2 Medium, and >=2 occupied child sockets, got ${JSON.stringify(cm)}`,
            );
          }
        }
      }
    }

    // 1. Check required Chinese navigation tabs
    for (const tabLabel of requiredTabs) {
      if (!loadedSnapshot.bodyText.includes(tabLabel)) {
        issues.push(`Missing Chinese tab "${tabLabel}"`);
      }
    }

    // 2. Check Chinese class & ascendancy rendered cleanly
    if (viewport.mobile) {
      const mh = loadedSnapshot.mobileHeaderText;
      if (!HAS_CJK_RE.test(mh)) {
        issues.push(`Mobile header lacks Chinese class/ascendancy text ("${mh}")`);
      } else if (expectedAscZh && !mh.includes(expectedAscZh)) {
        issues.push(`Mobile header expected "${expectedAscZh}", got "${mh}"`);
      } else if (!expectedAscZh && expectedClassZh && !mh.includes(expectedClassZh)) {
        issues.push(`Mobile header expected "${expectedClassZh}", got "${mh}"`);
      }
    } else {
      const selected = loadedSnapshot.selectedOptionTexts;
      if (selected.length < 2) {
        issues.push(`Expected class & ascendancy selector controls, found ${selected.length}`);
      } else {
        const [classText, ascText] = selected;
        if (!HAS_CJK_RE.test(classText || '')) {
          issues.push(`Desktop class label not Chinese ("${classText}")`);
        } else if (expectedClassZh && classText !== expectedClassZh) {
          issues.push(`Desktop class expected "${expectedClassZh}", got "${classText}"`);
        }
        if (expectedAscZh) {
          if (!HAS_CJK_RE.test(ascText || '')) {
            issues.push(`Desktop ascendancy label not Chinese ("${ascText}")`);
          } else if (ascText !== expectedAscZh) {
            issues.push(`Desktop ascendancy expected "${expectedAscZh}", got "${ascText}"`);
          }
        }
      }
    }

    // 3. Check for forbidden tokens in initial Tree view
    issues.push(...inspectTextForLeaks(loadedSnapshot.bodyText, 'Tree tab'));

    // 4. Mobile 390px horizontal overflow check
    if (viewport.mobile) {
      if (loadedSnapshot.scrollWidth > loadedSnapshot.clientWidth) {
        issues.push(
          `Horizontal overflow on ${viewport.width}px mobile: documentElement.scrollWidth (${loadedSnapshot.scrollWidth}) > clientWidth (${loadedSnapshot.clientWidth})`,
        );
      }
      if (loadedSnapshot.bodyScrollWidth > loadedSnapshot.innerWidth) {
        issues.push(
          `Horizontal overflow on ${viewport.width}px mobile: body.scrollWidth (${loadedSnapshot.bodyScrollWidth}) > innerWidth (${loadedSnapshot.innerWidth})`,
        );
      }
    }

    // 5. Switch to 技能 and 装备/裝備 tabs to verify rendered skills/items text quality in both viewports
    const tabsToCheck = targetLocale === 'zh-TW' ? ['技能', '裝備'] : ['技能', '装备'];
    for (const tabName of tabsToCheck) {
      await cdpClick(cdp, viewport, navButton(tabName), `${tabName} navigation`);
      const heading = tabName === '技能' ? (targetLocale === 'zh-TW' ? '技能串連組' : '技能连接组')
        : (targetLocale === 'zh-TW' ? '已穿戴裝備' : '已穿戴装备');
      await waitForBrowser(cdp, `Array.from(document.querySelectorAll('main h2')).some(el => el.textContent.trim() === ${JSON.stringify(heading)}) &&
        ${tabName === '技能' ? `Boolean(document.querySelector('main input[type="checkbox"]'))` : `Boolean(document.querySelector('main textarea'))`}`, `${tabName} exclusive panel content`);
      const tabDeadline = Date.now() + 5000;
      let tabText = '';
      while (Date.now() < tabDeadline) {
        tabText = await cdp.evaluate(`document.body ? document.body.innerText || '' : ''`);
        if (!tabText.includes('加载面板中...') && !tabText.includes('載入面板中...')) break;
        await sleep(100);
      }
      await sleep(100);
      tabText = await cdp.evaluate(`document.body ? document.body.innerText || '' : ''`);
      issues.push(...inspectTextForLeaks(tabText, `${tabName} tab`));
      if (tabName === '装备' || tabName === '裝備') {
        const jewelParity = await cdp.evaluate(`(() => {
          const persisted = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build;
          const items = persisted?.items || {};
          const socketed = persisted?.tree?.socketedJewels || {};
          const activeSocketIds = Object.entries(socketed)
            .filter(([, itemId]) => Boolean(itemId && items[itemId]))
            .map(([id]) => Number(id));
          const missingDomIds = activeSocketIds.filter(
            (id) => !document.querySelector('[data-testid="jewel-socket-row-' + id + '"]'),
          );
          return {
            activeCount: activeSocketIds.length,
            renderedRows: document.querySelectorAll('[data-testid^="jewel-socket-row-"]').length,
            missingDomIds,
          };
        })()`);
        if (jewelParity.missingDomIds.length > 0) {
          issues.push(
            `${tabName} tab missing jewel socket rows for socketed nodeIds [${jewelParity.missingDomIds.join(', ')}] (rendered=${jewelParity.renderedRows}, activeSocketed=${jewelParity.activeCount})`,
          );
        }
        if (targetLocale === 'zh-CN') {
          const tradeLinkCheck = await cdp.evaluate(`(() => {
            const link = document.querySelector('[data-testid="item-trade-search-link"]');
            if (!link) return { present: false };
            const href = link.getAttribute('href') || '';
            try {
              const url = new URL(href);
              const q = JSON.parse(url.searchParams.get('q') || '{}');
              return {
                present: true,
                originAndPath: url.origin + url.pathname,
                status: q?.query?.status?.option || '',
                name: q?.query?.name || '',
                type: q?.query?.type || '',
                category: q?.query?.filters?.type_filters?.filters?.category?.option || '',
              };
            } catch (e) {
              return { present: true, parseError: String(e), href };
            }
          })()`);
          if (tradeLinkCheck.present) {
            const expectedPrefix =
              entry.game === 'poe2'
                ? 'https://poe.game.qq.com/trade2/search/poe2'
                : 'https://poe.game.qq.com/trade/search';
            if (tradeLinkCheck.parseError) {
              issues.push(`Invalid Tencent CN trade link URL: ${tradeLinkCheck.parseError}`);
            } else {
              if (tradeLinkCheck.originAndPath !== expectedPrefix) {
                issues.push(
                  `Expected Tencent CN trade URL "${expectedPrefix}", got "${tradeLinkCheck.originAndPath}"`,
                );
              }
              if (tradeLinkCheck.status !== 'securable') {
                issues.push(
                  `Expected Tencent CN trade status.option="securable", got "${tradeLinkCheck.status}"`,
                );
              }
              if (tradeLinkCheck.name && !HAS_CJK_RE.test(tradeLinkCheck.name)) {
                issues.push(`Tencent CN trade link leaked non-CJK name="${tradeLinkCheck.name}"`);
              }
              if (tradeLinkCheck.type && !HAS_CJK_RE.test(tradeLinkCheck.type)) {
                issues.push(`Tencent CN trade link leaked non-CJK type="${tradeLinkCheck.type}"`);
              }
              if (!tradeLinkCheck.name && !tradeLinkCheck.type && !tradeLinkCheck.category) {
                issues.push('Tencent CN trade link emitted empty query (no name, type, or category)');
              }
            }
          }
        }
      }
      if (viewport.mobile) {
        const overflow = await cdp.evaluate(`(() => ({
          scrollWidth: document.documentElement?.scrollWidth ?? 0,
          clientWidth: document.documentElement?.clientWidth ?? 0,
          bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
          innerWidth: window.innerWidth,
        }))()`);
        if (overflow.scrollWidth > overflow.clientWidth) {
          issues.push(
            `Horizontal overflow on mobile "${tabName}" tab: documentElement.scrollWidth (${overflow.scrollWidth}) > clientWidth (${overflow.clientWidth})`,
          );
        }
        if (overflow.bodyScrollWidth > overflow.innerWidth) {
          issues.push(
            `Horizontal overflow on mobile "${tabName}" tab: body.scrollWidth (${overflow.bodyScrollWidth}) > innerWidth (${overflow.innerWidth})`,
          );
        }
      }
    }

    // 6. Uncaught page errors & console errors (collected across initial load + tab navigation)
    for (const err of pageErrors) {
      issues.push(`Uncaught pageerror: ${err}`);
    }
    for (const err of consoleErrors) {
      issues.push(`Console error: ${err}`);
    }

    return {
      passed: issues.length === 0,
      issues,
      pageErrors,
      consoleErrors,
    };
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
    for (const err of pageErrors) issues.push(`pageerror: ${err}`);
    for (const err of consoleErrors) issues.push(`console.error: ${err}`);
    return { passed: false, issues, pageErrors, consoleErrors };
  } finally {
    cdp.close();
    await closePageTarget(port, target);
  }
}

async function waitForBrowser(cdp, expression, description, timeoutMs = BUILD_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  let poll = 0;
  while (Date.now() < deadline) {
    try {
      const result = await cdp.evaluate(expression);
      if (result) return result;
      lastError = null;
    } catch (err) {
      lastError = err;
    }
    await sleep(pollingDelay(poll++));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? ` (last error: ${lastError instanceof Error ? lastError.message : String(lastError)})` : ''}`,
  );
}

// Real input must reach the same visible target that a user can reach. In particular,
// DOM click() bypasses disabled controls, hit testing, drawers and modal backdrops.
async function cdpClick(cdp, viewport, locatorJs, description, offset = { x: 0, y: 0 }) {
  const { x: offX = 0, y: offY = 0, modifiers = 0 } = offset ?? {};
  const point = await cdp.evaluate(`(async () => {
    const el = (${locatorJs});
    const description = ${JSON.stringify(description)};
    if (!el) throw new Error(description + ': target missing');
    if (el.disabled) throw new Error(description + ': target disabled');
    let rect;
    let x = 0;
    let y = 0;
    let prevX = NaN;
    let prevY = NaN;
    let hit = null;
    let inViewport = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) throw new Error(description + ': target has no visible area');
      x = rect.left + rect.width / 2 + ${offX};
      y = rect.top + rect.height / 2 + ${offY};
      inViewport = x >= 0 && y >= 0 && x <= ${viewport.width} && y <= ${viewport.height};
      hit = inViewport ? document.elementFromPoint(x, y) : null;
      const stable = Math.abs(x - prevX) < 0.5 && Math.abs(y - prevY) < 0.5;
      prevX = x;
      prevY = y;
      if (stable && inViewport && hit && (hit === el || el.contains(hit))) break;
      await new Promise(requestAnimationFrame);
    }
    if (!inViewport)
      throw new Error(description + ': target center outside viewport (' + x + ', ' + y + ')');
    if (!hit || !(hit === el || el.contains(hit)))
      throw new Error(description + ': occluded by ' + (hit ? hit.tagName + '.' + hit.className + ' ' + hit.textContent.slice(0, 120) : 'nothing'));
    return { x, y };
  })()`);
  // Use Chrome's standard pointer tap in mobile metrics too: touchStart/End
  // synthesizes a second compatibility mouse click on this canvas, toggling twice.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, modifiers });
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1, modifiers });
  await sleep(45);
}

async function cdpUnallocateCanvasNode(cdp, viewport, locatorJs, description, offset = { x: 0, y: 0 }) {
  if (!viewport.mobile) {
    await cdpClick(cdp, viewport, locatorJs, description, { modifiers: 0, ...offset });
    return;
  }
  await cdpClick(cdp, viewport, locatorJs, description + ' (inspect on mobile)', { ...offset, modifiers: 0 });
  await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-node-unallocate-btn"]'))`, description + ' mobile unallocate control');
  await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-node-unallocate-btn"]')`, description + ' (confirm mobile unallocate)');
}

const navButton = label => `Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
const mainButton = label => `Array.from(document.querySelectorAll('main button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
const visible = selector => `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')`;

async function openTreeToolButton(cdp, viewport, testId, label) {
  const findVisible = visible(`[data-testid="${testId}"]`);
  const alreadyVisible = await cdp.evaluate(`Boolean(${findVisible})`);
  if (!alreadyVisible) {
    const triggerSel = viewport.mobile
      ? '[data-testid="mobile-tree-tools-btn"], button:has(svg.lucide-sliders-horizontal)'
      : '[data-testid="tree-tools-menu-btn"]';
    const hasTrigger = await cdp.evaluate(`Boolean(${visible(triggerSel)})`);
    if (hasTrigger) {
      await cdpClick(cdp, viewport, visible(triggerSel), `${label} tools menu`);
      await waitForBrowser(cdp, `Boolean(${findVisible})`, `${label} button visible`);
    }
  }
  await cdpClick(cdp, viewport, findVisible, label);
}

// Negative domain checks must inspect the opened menu, not an unmounted subtree.
async function setTreeToolsOpen(cdp, viewport, open) {
  const trigger = visible(viewport.mobile
    ? '[data-testid="mobile-tree-tools-btn"], button:has(svg.lucide-sliders-horizontal)'
    : '[data-testid="tree-tools-menu-btn"]');
  const expanded = await cdp.evaluate(`(${trigger})?.getAttribute('aria-expanded')`);
  if (expanded !== 'true' && expanded !== 'false') throw new Error('Missing tree tools menu trigger or aria-expanded');
  if ((expanded === 'true') !== open) {
    await cdpClick(cdp, viewport, trigger, open ? 'Open tree tools menu' : 'Close tree tools menu');
  }
  await waitForBrowser(cdp, `(${trigger})?.getAttribute('aria-expanded') === '${open}'`, 'Tree tools menu state');
}

async function fillControl(cdp, locator, value) {
  await cdp.evaluate(`(() => {
    const el = (${locator});
    if (!el) throw new Error('Missing input: ' + ${JSON.stringify(locator)});
    const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(60);
}

async function unequipChest(cdp, viewport) {
  const locator = `Array.from(document.querySelectorAll('main div.pob-panel')).find(el => el.querySelector('div.text-zinc-400')?.textContent.trim() === '胸甲')?.querySelector('button[title="卸下"]')`;
  const before = await cdp.evaluate(`window.__WEBPOB_STATE__().build.equippedCount`);
  await cdpClick(cdp, viewport, locator, 'Unequip equipped chest');
  await waitForBrowser(cdp, `window.__WEBPOB_STATE__().build.equippedCount === ${before - 1}`, 'equipped count to decrement exactly once');
}

async function functionalViewport(port, viewport, verify) {
  const target = await createPageTarget(port);
  const cdp = new CdpClient(target.webSocketDebuggerUrl, target.browserContextId);
  const issues = [];
  const pageErrors = [];
  const consoleErrors = [];
  let evidence;
  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.mobile ? 2 : 1, mobile: viewport.mobile,
    });
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await cdp.send('Page.bringToFront').catch(() => {});
    cdp.on('Runtime.exceptionThrown', p => pageErrors.push(String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception')));
    cdp.on('Runtime.consoleAPICalled', p => {
      if (p.type === 'error') consoleErrors.push((p.args || []).map(a => a.description ?? a.value ?? a.type).join(' '));
    });
    cdp.on('Log.entryAdded', p => {
      if (p.entry?.level === 'error') consoleErrors.push(p.entry.text || 'browser log error');
    });
    evidence = await verify(cdp, issues);
    const appState = await cdp.evaluate("({ experiments: window.__WEBPOB_STATE__?.().experiments })");
    if (appState?.experiments?.['tree-compare'] !== true) issues.push('Functional check did not restore default tree comparison');
    if (await cdp.evaluate("document.querySelectorAll('[data-testid=active-experiments-badge]').length") !== 0)
      issues.push('Unexpected Beta badge after functional check');
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  } finally {
    cdp.close();
    await closePageTarget(port, target);
  }
  for (const error of pageErrors) issues.push(`pageerror: ${error}`);
  for (const error of consoleErrors) issues.push(`console.error: ${error}`);
  return { passed: issues.length === 0, issues, pageErrors, consoleErrors, evidence };
}

let poe2Starter;

// The app starts on the PoE 1 sample when browser storage is empty. Seed the
// real PoE 2 sample before startup for scoped checks that need the sample UI.
async function navigateToSample(cdp, locale, gameFilter) {
  const url = `${BASE_URL}/?lang=${locale}`;
  if (gameFilter !== 'poe2') {
    await cdp.send('Page.navigate', { url });
    return;
  }
  poe2Starter ??= import('tsx/esm/api')
    .then(({ tsImport }) => tsImport('../packages/data/src/samples.ts', import.meta.url))
    .then(({ getSampleBuild }) => getSampleBuild('poe2'));
  const snapshot = JSON.stringify({ build: await poe2Starter, locale });
  const stamp = JSON.stringify(Date.now());
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      if (window.top !== window) return;
      if (!localStorage.getItem('webpob_state_v1')) {
        localStorage.setItem('webpob_state_v1', ${JSON.stringify(snapshot)});
      }
      window.__WEBPOB_E2E_SAMPLE__ = ${stamp};
    })()`,
  });
  try {
    await cdp.send('Page.navigate', { url });
    await waitForBrowser(cdp, `window.__WEBPOB_E2E_SAMPLE__ === ${stamp} &&
      window.__WEBPOB_STATE__?.().build.game === 'poe2' &&
      window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading`, `PoE 2 ${locale} sample`);
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

async function inspectFunctionalTab(cdp, context, issues) {
  const snapshot = await waitForBrowser(cdp, `(() => {
    if (!document.documentElement || !document.body) return null;
    return {
      text: document.body.innerText || '',
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bodyWidth: document.body.scrollWidth || 0,
      innerWidth: window.innerWidth,
      lang: document.documentElement.lang,
      nav: Array.from(document.querySelectorAll('nav button')).map(b => b.textContent.trim()),
    };
  })()`, `${context} document`);
  issues.push(...inspectTextForLeaks(snapshot.text, context));
  if (snapshot.scrollWidth > snapshot.clientWidth || snapshot.bodyWidth > snapshot.innerWidth) {
    issues.push(`${context}: horizontal overflow (${snapshot.scrollWidth}/${snapshot.clientWidth}, body ${snapshot.bodyWidth}/${snapshot.innerWidth})`);
  }
  return snapshot;
}

async function verifyTraditionalItemPaste(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36', acceptLanguage: 'zh-TW,zh;q=0.9,en;q=0.8',
    });
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW` });
    await waitForBrowser(cdp, `document.documentElement?.lang === 'zh-TW' &&
      Array.from(document.querySelectorAll('nav button')).some(b => b.textContent.trim() === '裝備') &&
      typeof window.__WEBPOB_STATE__ === 'function' && !window.__WEBPOB_STATE__().dataLoading`, 'Traditional Chinese app');
    await cdpClick(cdp, viewport, navButton('裝備'), 'TW Items tab');
    await waitForBrowser(cdp, `document.querySelector('main textarea') && !window.__WEBPOB_STATE__().dataLoading`, 'item paste textarea');
    const itemText = [
      '物品種類: 胸甲', '稀有度: 稀有', '蒼穹 守護者', '符文冠軍胸甲', '--------',
      '品質: +20% (已增強)', '護甲: 850 (已增強)', '能量護盾: 520 (已增強)', '--------',
      '需求:', '等級: 78', '力量: 112', '智慧: 112', '--------', '+45 最大生命 (rune)', '--------',
      '+115 最大生命', '火焰和閃電抗性 +38%', '力量和智慧 +26', '該裝備的護甲提高 85%',
      '法術傷害提高 48%', '獲得相當於傷害 15% 的額外閃電傷害',
    ].join('\n');
    const nativeItemText = itemText
      .replace('火焰和閃電抗性 +38%', '+38% 火焰與閃電抗性')
      .replace('力量和智慧 +26', '+26 力量與智慧')
      .replace('該裝備的護甲提高 85%', '增加 85% 該裝備的護甲')
      .replace('法術傷害提高 48%', '增加 48% 法術傷害');
    const pastes = [];
    for (const [style, pasteText] of [['suffix', itemText], ['native-verb-front', nativeItemText]]) {
      await unequipChest(cdp, viewport);
      await sleep(500);
      const before = await settledCalcSnapshot(cdp);
      await cdp.evaluate(`(() => {
        const ta = document.querySelector('main textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(pasteText)});
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdpClick(cdp, viewport, mainButton('解析並穿戴'), 'TW parse and equip');
      await waitForBrowser(cdp, `Boolean(document.body?.innerText.includes('詞綴已生效'))`, 'Traditional Chinese applied-mod feedback');
      const after = await settledCalcSnapshot(cdp);
      for (const [stat, delta] of [['life', 100], ['energyShield', 400], ['armour', 500]]) {
        if (!(after[stat] > before[stat] + delta)) issues.push(`TW ${style} chest: expected ${stat} gain >${delta}, before=${before[stat]}, after=${after[stat]}`);
      }
      if (!(after.totalDps > before.totalDps * 1.1)) issues.push(`TW ${style} chest: expected DPS gain >10%, before=${before.totalDps}, after=${after.totalDps}`);
      const snapshot = await inspectFunctionalTab(cdp, `zh-TW ${style} item paste ${viewport.name}`, issues);
      const feedback = snapshot.text.match(/詞綴已生效\s+(\d+)\/(\d+)/);
      if (!feedback || Number(feedback[1]) !== 7 || Number(feedback[2]) !== 7) {
        issues.push(`TW ${style} chest: expected all seven modifiers to parse and apply, got ${feedback?.[0] || 'no modifier count'}`);
      }
      pastes.push({ style, before, after, modifiersActive: feedback?.[0] || null });
    }
    for (const stat of ['life', 'energyShield', 'armour', 'totalDps']) {
      const [suffix, native] = pastes.map(paste => paste.after[stat] - paste.before[stat]);
      if (suffix !== native) issues.push(`TW native ${stat} delta differs from suffix syntax (${native} !== ${suffix})`);
    }
    return { pastes };
  });
}

const PARITY_STATS = ['totalDps', 'effectiveHitPool', 'life', 'energyShield', 'mana', 'spirit', 'spiritUnreserved'];

async function settledCalcSnapshot(cdp) {
  let previous = '';
  let stable = 0;
  return waitForBrowser(cdp, `(() => {
    const s = window.__WEBPOB_STATE__?.();
    return s && !s.dataLoading && s.calcReady === true && (s.calc.life > 0 || s.calc.energyShield > 0) &&
      Number.isFinite(s.calc.totalDps) ? s.calc : null;
  })()`, 'worker calculation').then(async first => {
    let snapshot = first;
    const deadline = Date.now() + BUILD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const state = await cdp.evaluate(`(() => { const s = window.__WEBPOB_STATE__?.();
        return { calc: s?.calc, ready: Boolean(s && !s.dataLoading && s.calcReady) }; })()`);
      const key = JSON.stringify(state.calc);
      stable = state.ready && key === previous ? stable + 1 : 0;
      snapshot = state.calc;
      if (stable >= 3) return snapshot;
      previous = key;
      await sleep(200);
    }
    throw new Error('Worker calculation did not settle');
  });
}

const MIN_RENDERED_AFFIX_LOCALIZATION = 0.95;

async function inspectRenderedItemAffixes(cdp, viewport, context, issues) {
  // ItemsTab renders modifier details for the selected slot, so select every equipped
  // card and measure the actual DOM text, including repeated affixes on distinct items.
  const selector = 'main .pob-panel.cursor-pointer';
  const indices = await cdp.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
    .flatMap((card, i) => card.querySelector('button[title="卸下"], button[title="Unequip"]') ? [i] : [])`);
  const slots = [];
  for (const index of indices) {
    const locator = `document.querySelectorAll(${JSON.stringify(selector)})[${index}]`;
    await cdpClick(cdp, viewport, `(${locator}).querySelector('.text-zinc-400 span')`, 'Inspect equipped item slot ' + index);
    await waitForBrowser(cdp, `(${locator}).classList.contains('ring-1')`, 'equipped item selection');
    slots.push(await cdp.evaluate(`(() => {
      const card = (${locator});
      const containers = Array.from(document.querySelectorAll('main div.border-t')).filter(el =>
        el.classList.contains('space-y-0.5') &&
        (el.classList.contains('text-sky-300') || el.classList.contains('text-indigo-200')));
      const lines = containers.flatMap(el => Array.from(el.children)
        .filter(line => line.getClientRects().length > 0).map(line => line.innerText.trim()).filter(Boolean));
      return { slot: card.querySelector('.text-zinc-400 span')?.textContent.trim() || '', lines };
    })()`));
  }
  const rendered = await cdp.evaluate(`(() => {
    const build = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
    // Nested Abyssal socket items are imported in equipped too, but ItemsTab's
    // regular slot inspector does not render them. Match its public slot contract.
    const slotNames = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt',
      ...(build.game === 'poe1' ? ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5']
        : ['Weapon 1 Swap', 'Weapon 2 Swap', 'Flask 1', 'Flask 2', 'Charm 1', 'Charm 2', 'Charm 3'])];
    const visibleItems = Object.entries(build.equipped).filter(([slot, id]) => slotNames.includes(slot) && build.items[id]);
    const excludedSlots = Object.keys(build.equipped).filter(slot => !slotNames.includes(slot));
    const expectedLines = visibleItems.reduce((total, [, id]) => {
      const item = build.items[id];
      return total + (item?.implicits.length || 0) + (item?.explicits.length || 0);
    }, 0);
    return { slots: ${JSON.stringify(slots)}, expectedLines, excludedSlots, equippedCount: visibleItems.length };
  })()`);
  if (rendered.slots.length === 0 || rendered.slots.length !== rendered.equippedCount) {
    issues.push(`${context}: expected ${rendered.equippedCount} equipped item cards, inspected ${rendered.slots.length}`);
  }
  const lines = rendered.slots.flatMap(slot => slot.lines);
  if (lines.length !== rendered.expectedLines) {
    issues.push(`${context}: expected ${rendered.expectedLines} equipped affix lines, rendered ${lines.length}`);
  }
  const localized = lines.filter(line => HAS_CJK_RE.test(line)).length;
  const ratio = lines.length ? localized / lines.length : 0;
  const untranslated = lines.filter(line => !HAS_CJK_RE.test(line));
  for (const line of lines) issues.push(...inspectTextForLeaks(line, `${context} affix`));
  if (ratio < MIN_RENDERED_AFFIX_LOCALIZATION) {
    issues.push(`${context}: rendered affix localization ${(ratio * 100).toFixed(2)}% (${localized}/${lines.length}) < 95%; untranslated: ${untranslated.join(' | ')}`);
  }
  return { localized, total: lines.length, expectedTotal: rendered.expectedLines, ratio, untranslated,
    slotsInspected: rendered.slots.length, excludedSlots: rendered.excludedSlots };
}

async function verifyTrilingualParity(port, viewport, entries) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const benchmarks = [];
    const tabs = {
      en: ['Tree', 'Skills', 'Items', 'Calcs', 'Configuration', 'Import / Export', 'Notes'],
      'zh-CN': ['天赋树', '技能', '装备', '计算明细', '配置', '导入 / 导出', '笔记'],
      'zh-TW': ['天賦樹', '技能', '裝備', '計算明細', '設定', '匯入 / 匯出', '筆記'],
    };
    const tabIds = ['tree', 'skills', 'items', 'calcs', 'config', 'import', 'notes'];
    const headings = {
      en: ['', 'Skill Socket Groups', '', 'Calculation Breakdown', 'Build Configuration', 'Import / Export Build', 'Build Notes'],
      'zh-CN': ['', '技能连接组', '', '数值计算明细', '战斗与环境配置', '导入 / 导出 BD', 'BD 笔记'],
      'zh-TW': ['', '技能串連組', '', '數值計算明細', '戰鬥與環境設定', '匯入 / 匯出 BD', 'BD 筆記'],
    };
    for (const entry of entries) {
      const snapshots = {};
      const affixCoverage = {};
      for (const locale of Object.keys(tabs)) {
        await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
        await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${entry.pobCode.trim()}` });
        await waitForBrowser(cdp, `(() => {
          const s = window.__WEBPOB_STATE__?.();
          return document.documentElement?.lang === ${JSON.stringify(locale)} && s && !s.dataLoading && s.calcReady === true &&
            !['sample-poe1-arc', 'sample-poe2-spark'].includes(s.build.id) &&
            s.build.game === ${JSON.stringify(entry.game)} && s.build.level === ${entry.level} && s.build.ascendancyId === ${JSON.stringify(entry.ascendancyName)} && s.calc.totalDps > 0;
        })()`, `${entry.id} ${locale} benchmark import`);
        const initialCalc = await settledCalcSnapshot(cdp);
        snapshots[locale] = Object.fromEntries(PARITY_STATS.map(stat => [stat, initialCalc[stat]]));
        for (let i = 0; i < tabIds.length; i++) {
          const label = tabs[locale][i];
          await cdpClick(cdp, viewport, navButton(label), `${locale} ${label} tab`);
          // React can retain the preceding tab during a lazy import; activeTab alone
          // does not establish that the intended content has actually rendered.
          const contentReady = i === 0 ? `Boolean(document.querySelector('main canvas'))`
            : i === 2 ? `Boolean(document.querySelector('main textarea'))`
              : `document.querySelector('main h2')?.textContent.trim() === ${JSON.stringify(headings[locale][i])}`;
          await waitForBrowser(cdp, `window.__WEBPOB_STATE__().activeTab === ${JSON.stringify(tabIds[i])} && (${contentReady})`, `${entry.id} ${locale} ${label} tab`);
          await sleep(250);
          const snapshot = await inspectFunctionalTab(cdp, `${entry.id} ${locale} ${label} ${viewport.name}`, issues);
          if (snapshot.lang !== locale) issues.push(`${label}: document.lang changed to ${snapshot.lang}`);
          if (locale === 'zh-TW') {
            for (const label of ['裝備', '設定', '匯入 / 匯出']) if (!snapshot.nav.includes(label)) issues.push(`Missing TW navigation: ${label}`);
            for (const label of ['装备', '配置', '导入']) if (snapshot.nav.some(text => text.includes(label))) issues.push(`Simplified navigation leak: ${label}`);
          }
          if (tabIds[i] === 'items' && locale !== 'en') {
            affixCoverage[locale] = await inspectRenderedItemAffixes(cdp, viewport, `${entry.id} ${locale} ${viewport.name}`, issues);
          }
          if (tabIds[i] === 'import') {
            const clippedInputs = await cdp.evaluate(`(() => {
              const vw = document.documentElement.clientWidth;
              return Array.from(document.querySelectorAll('main input'))
                .map((el) => ({ placeholder: el.getAttribute('placeholder') || '', right: Math.round(el.getBoundingClientRect().right), vw }))
                .filter((r) => r.right > r.vw + 1);
            })()`);
            if (Array.isArray(clippedInputs) && clippedInputs.length > 0) {
              issues.push(`${entry.id} ${locale} ${viewport.name} Import tab input clipped past viewport: ${JSON.stringify(clippedInputs)}`);
            }
          }
        }
        const calc = await settledCalcSnapshot(cdp);
        for (const stat of PARITY_STATS) {
          if (!Number.isFinite(calc[stat])) issues.push(`${entry.id} ${locale}: invalid ${stat}=${calc[stat]}`);
          if (calc[stat] !== initialCalc[stat]) issues.push(`${entry.id} ${locale}: ${stat} changed while visiting tabs (${initialCalc[stat]} -> ${calc[stat]})`);
          if (locale !== 'en' && calc[stat] !== snapshots.en[stat]) issues.push(`${entry.id} ${locale}: ${stat} differs from en (${calc[stat]} !== ${snapshots.en[stat]})`);
        }
      }
      benchmarks.push({ buildId: entry.id, snapshots, affixCoverage, tabsChecked: 21 });
    }
    return { benchmarks, tabsChecked: benchmarks.length * 21 };
  });
}

async function verifyTimelessSocketFinder(cdp, viewport, issues) {
  // Witch to #61419 with Cruel Preparation and Deep Thoughts in range.
  const xml = `<PathOfBuilding>
    <Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0"
      nodes="54447,57264,37569,36542,4397,7938,1031,19635,53279,61419,33755,21958,60388,24362"/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1">
      <Gem nameSpec="Arc" level="20" quality="0" enabled="true"/>
    </Skill></SkillSet></Skills>
    <Items activeItemSet="1"><ItemSet id="1"/></Items>
  </PathOfBuilding>`;
  const control = id => visible(`[data-testid="${id}"]`);
  const click = async id => {
    await waitForBrowser(cdp, `Boolean(${control(id)})`, id);
    await cdpClick(cdp, viewport, control(id), id);
  };
  await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=en#pob=${deflateSync(xml).toString('base64url')}` });
  await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.allocatedNodeIds.includes(61419) &&
    Boolean(${visible('main canvas')})`, 'PoE 1 synthetic socket #61419');
  const before = await settledCalcSnapshot(cdp);
  await fillControl(cdp, visible('main input[type="text"]'), '#61419');
  const jump = visible('main button[data-testid="tree-search-next-btn"]');
  await waitForBrowser(cdp, `Boolean(${jump})`, 'Socket #61419 search match');
  await cdpClick(cdp, viewport, jump, 'Center socket #61419');
  await sleep(650);
  await cdp.evaluate('document.activeElement?.blur()');
  await cdpClick(cdp, viewport, visible('main canvas'), 'Open socket #61419');
  await click('jewel-modal-timeless-tab');
  await click('jewel-modal-open-timeless-btn');
  await waitForBrowser(cdp, `(${control('timeless-finder-modal')})?.dataset.initialSynced === 'true' &&
    (${control('timeless-socket-select')})?.value === '61419'`, 'Finder preselected socket #61419');
  await cdp.evaluate(`(() => {
    const select = ${control('timeless-jewel-select')};
    select.value = 'brutalRestraint';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitForBrowser(cdp, `(${control('timeless-jewel-select')})?.value === 'brutalRestraint'`, 'Brutal Restraint selected');
  await click('timeless-mod-search-input');
  await fillControl(cdp, control('timeless-mod-search-input'), 'maximum Life');
  const lifeMod = `Array.from(document.querySelectorAll('[data-testid="timeless-mod-option"]'))
    .find(el => el.textContent.includes('4% increased maximum Life'))`;
  await waitForBrowser(cdp, `Boolean(${lifeMod})`, 'Brutal Restraint life modifier');
  await cdpClick(cdp, viewport, lifeMod, 'Select maximum life modifier');
  await waitForBrowser(cdp, `(${lifeMod})?.getAttribute('aria-selected') === 'true'`, 'Selected life modifier');
  await click('timeless-mod-dropdown-toggle');
  await waitForBrowser(cdp, `!${control('timeless-mod-listbox')}`, 'Affix list collapsed');
  await click('timeless-search-btn');
  await waitForBrowser(cdp, `Boolean(${control('timeless-seed-row')})`, 'Socket #61419 seed results', 60_000);
  const rows = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="timeless-seed-row"]'), row => ({
    seed: Number(row.querySelector('strong').textContent.slice(1)),
    score: Number(row.textContent.match(/Score: (\\d+)/)?.[1] ?? -1),
    dps: parseFloat(row.textContent.match(/([+-]?[\\d.]+)% DPS/)?.[1]),
    ehp: parseFloat(row.textContent.match(/([+-]?[\\d.]+)% EHP/)?.[1]),
  }))`);
  // Unit weights and allocated scope make the hit counts equal to the score, leaving seed as the tie-break.
  const top = rows[0];
  if (top?.seed !== 603 || top.score !== 2 || rows.at(-1).score !== 1 ||
      rows.some(({ seed, score }, i) => !Number.isInteger(seed) || seed < 500 || seed > 8000 ||
        (i && (score > rows[i - 1].score || (score === rows[i - 1].score && seed <= rows[i - 1].seed))))) {
    issues.push(`Unexpected #61419 ranking: ${JSON.stringify(rows.map(({ seed, score }) => [seed, score]))}`);
  }
  await cdpClick(cdp, viewport, `(${control('timeless-seed-row')}).querySelector('summary')`, 'Preview top seed');
  await waitForBrowser(cdp, `['Cruel Preparation', 'Deep Thoughts'].every(name =>
    (${control('timeless-seed-row')}).querySelector('details[open]')?.innerText.includes(name))`, 'Both allocated notables in preview');
  await inspectFunctionalTab(cdp, `Socket #61419 preview ${viewport.name}`, issues);
  await click('timeless-equip-btn');
  const persisted = await waitForBrowser(cdp, `(() => {
    const b = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}').build;
    const id = b?.tree.socketedJewels?.[61419];
    const item = b?.items[id];
    return b?.tree.allocatedNodeIds.includes(61419) && item?.name === 'Brutal Restraint' &&
      item.rawText.includes('service of ${top.seed} dekhara') && id;
  })()`, 'Persisted Brutal Restraint seed at #61419');
  await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calc.life > ${before.life}`, 'Socket #61419 maximum life increase');
  const after = await settledCalcSnapshot(cdp);
  const delta = key => Number(((after[key] - before[key]) / Math.max(1, before[key]) * 100).toFixed(1));
  if (top.dps !== delta('totalDps') || top.ehp !== delta('effectiveHitPool')) issues.push('Socket #61419 preview differs from equipped DPS/EHP');
  await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW` });
  await waitForBrowser(cdp, `document.documentElement.lang === 'zh-TW' &&
    window.__WEBPOB_STATE__?.().build.socketedJewels[61419] === ${JSON.stringify(persisted)}`, 'Reloaded socket #61419');
  const reloaded = await settledCalcSnapshot(cdp);
  if (reloaded.life !== after.life) issues.push('Socket #61419 life changed after reload');
  return { top, lifeBefore: before.life, lifeAfter: after.life, lifeReloaded: reloaded.life };
}

async function verifyTimelessFinder(port, viewport, builds, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const fixtureSession = gameFilter === 'poe2' ? null : await installLocalTimelessFixtures(cdp, BASE_URL);
    const localFixtures = Boolean(fixtureSession);
    if (localFixtures) console.log(`Timeless ${viewport.name}: local fixture cells; remote R2 acceptance remains separate.`);
    const socketFinder = gameFilter === 'poe2' ? undefined : await verifyTimelessSocketFinder(cdp, viewport, issues);
    const buildIds = [['poe2', 'poe2-stormweaver-spark'], ['poe1', 'poe1-juggernaut-heavy-strike']];
    for (const [game, id] of buildIds) {
      if (gameFilter !== 'all' && gameFilter !== game) continue;
      const entry = builds.find(entry => entry.id === id);
      if (!entry) throw new Error(`Missing Timeless Finder fixture: ${id}`);
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${entry.pobCode.trim()}` });
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.game === ${JSON.stringify(entry.game)} &&
        window.__WEBPOB_STATE__?.().calcReady === true &&
        !['sample-poe1-arc', 'sample-poe2-spark'].includes(window.__WEBPOB_STATE__?.().build.id) &&
        window.__WEBPOB_STATE__?.().build.level === ${entry.level} && !window.__WEBPOB_STATE__?.().dataLoading`, `${entry.game} finder fixture`);
      await settledCalcSnapshot(cdp);
      if (entry.game === 'poe2') {
        await setTreeToolsOpen(cdp, viewport, true);
        await waitForBrowser(cdp, `Boolean(${visible('[data-testid="open-poe2-jewel-workshop-btn"]')})`, 'PoE 2 tools mounted for Timeless exclusion');
        const poe2FinderExcluded = !await cdp.evaluate(`document.querySelectorAll('[data-testid="open-timeless-finder-btn"]').length`);
        if (!poe2FinderExcluded) issues.push('PoE 2 unexpectedly renders the PoE 1 Timeless Jewel Finder');
        await setTreeToolsOpen(cdp, viewport, false);
        if (gameFilter === 'poe2') return { poe2FinderExcluded };
      }
    }
    const before = await settledCalcSnapshot(cdp);
    const beforeStrength = await cdp.evaluate(`Number(Array.from(document.querySelectorAll('aside .text-rose-400')).find(el => el.textContent.trim() === '力量')?.parentElement.querySelector('.font-bold')?.textContent)`);
    const beforeJewels = await cdp.evaluate(`JSON.parse(localStorage.getItem('webpob_state_v1')).build.tree.socketedJewels || {}`);
    await openTreeToolButton(cdp, viewport, 'open-timeless-finder-btn', 'Timeless control');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="timeless-preset-chip"]')) && document.querySelector('[data-testid="timeless-finder-modal"]')?.getAttribute('data-initial-synced') === 'true'`,
      'Timeless presets',
      60_000,
    );
    await inspectFunctionalTab(cdp, `Timeless CN ${viewport.name}`, issues);
    const socket = await cdp.evaluate(`Number(document.querySelector('[data-testid="timeless-socket-select"]').value)`);
    const modalOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
    if (modalOverflow) issues.push('Timeless finder modal horizontal overflow');
    const emptyHint = await cdp.evaluate(`(() => {
      const hint = document.querySelector('[data-testid="timeless-desired-empty-hint"]');
      return Boolean(hint?.getClientRects().length && document.querySelector('[data-testid="timeless-finder-modal"]').textContent.includes('已选 0 项'));
    })()`);
    if (!emptyHint) issues.push('Missing Timeless empty modifier hint or selected count');
    const setMinimumScore = async minimum => {
      await cdp.evaluate(`(() => {
        const input = document.querySelector('[data-testid="timeless-min-score-input"]');
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, String(${minimum}));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    };
    await setMinimumScore(1);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-search-btn"]')`, 'Search without target affixes');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-search-guidance"]') && document.querySelector('[data-testid="timeless-mod-listbox"]'))`, 'Empty criteria guidance and open affix list');
    if (await cdp.evaluate(`document.querySelectorAll('[data-testid="timeless-seed-row"]').length`)) issues.push('Empty Timeless criteria returned seed rows');
    await setMinimumScore(0);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    // Exercise Thread of Hope ring linkage + quick scope & per-node filter (Desktop + Mobile 0 overflow)
    const tohToggleReady = await cdp.evaluate(`(() => {
      const el = document.querySelector('[data-testid="timeless-toh-toggle"]');
      return Boolean(el && !el.disabled);
    })()`);
    if (!tohToggleReady) {
      issues.push('Timeless finder Thread of Hope toggle missing or unexpectedly disabled');
    } else {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-toh-toggle"]')`, 'Enable Thread of Hope linkage');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="timeless-toh-socket-select"]') && document.querySelector('[data-testid="timeless-toh-size-select"]') && document.querySelectorAll('[data-testid="timeless-toh-node-badge"]').length > 0)`,
        'Thread of Hope ring controls & overlapping notable badges',
        10_000,
      );
      const tohOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
      if (tohOverflow) issues.push('Timeless finder modal horizontal overflow with Thread of Hope panel open');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-toh_only"]')`, 'Select Thread of Hope ring only scope');
      await sleep(80);
      const tohCounts = await cdp.evaluate(`(() => {
        const badges = document.querySelectorAll('[data-testid="timeless-toh-node-badge"]').length;
        const checked = document.querySelectorAll('[data-testid="timeless-node-filter-item"] input[type="checkbox"]:checked').length;
        return { badges, checked };
      })()`);
      if (!(tohCounts.badges > 0 && tohCounts.checked === tohCounts.badges)) {
        issues.push(`Thread of Hope ring-only scope mismatch: badges=${tohCounts.badges}, checked=${tohCounts.checked}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-node-filter-item"] input[type="checkbox"]:checked')`, 'Toggle individual notable checkbox');
      await sleep(80);
      const afterUncheck = await cdp.evaluate(`document.querySelectorAll('[data-testid="timeless-node-filter-item"] input[type="checkbox"]:checked').length`);
      if (afterUncheck !== tohCounts.checked - 1) {
        issues.push(`Per-node checkbox toggle failed: expected ${tohCounts.checked - 1}, got ${afterUncheck}`);
      }
      // Run an actual seed search with Thread of Hope + Allocated scope enabled to verify selectedNodeIds end-to-end
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-allocated_plus_toh"]')`, 'Select Allocated + Thread of Hope scope');
      await sleep(60);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-preset-chip"]')`, 'Run ToH-filtered seed search');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-seed-row"]'))`, 'ToH-filtered Timeless seed search results', 60_000);
      const tohSearchOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
      if (tohSearchOverflow) issues.push('Timeless finder modal horizontal overflow after ToH-filtered seed search');
      // Remove added preset mod & restore default state before running baseline Lethal Pride search
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-finder-modal"] button[aria-label="移除"]')`, 'Remove ToH test desired mod');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-toh-toggle"]')`, 'Disable Thread of Hope linkage');
      await sleep(80);
    }
    // Exercise target affix searchable combobox (bilingual keyword filtering + zero dropdown overflow)
    await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-testid="timeless-mod-search-input"]');
      if (!input) throw new Error('Missing Timeless mod search input');
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '双倍');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-mod-option"]').length > 0`, 'Timeless target affix search results', 15_000);
    const searchOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
    if (searchOverflow) issues.push('Timeless finder modal horizontal overflow while mod search open');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-mod-search-clear"]')`, 'Timeless control');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    // The cold search must expose a cancel action without overflowing the modal.
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="timeless-preset-chip"]')).find(button => button.textContent.includes('20'))`, 'Start cancellable Timeless search');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-cancel"]'))`, 'Timeless cancel button');
    const cancelOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
    if (cancelOverflow) issues.push('Timeless finder modal horizontal overflow while searching');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-cancel"]')`, 'Cancel Timeless search');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="timeless-cancel"]')`, 'Timeless search cancellation');
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="timeless-preset-chip"]')).find(button => button.textContent.includes('20'))`, 'Timeless control');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-seed-row"]'))`, 'Timeless seed search', 90_000);
    const seed = await cdp.evaluate(`document.querySelector('[data-testid="timeless-seed-row"] strong').textContent`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-equip-btn"]')`, 'Timeless control');
    await waitForBrowser(cdp, `(() => { const build = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
      const id = build.tree.socketedJewels?.[${socket}]; return Boolean(id && build.items[id]?.name === 'Lethal Pride'); })()`, 'equipped seed', 60_000);
    await waitForBrowser(cdp, `(() => { const calc = window.__WEBPOB_STATE__().calc; return calc.life !== ${before.life} || calc.armour !== ${before.armour} || calc.totalDps !== ${before.totalDps}; })()`, 'real Timeless worker impact', 60_000);
    const after = await settledCalcSnapshot(cdp);
    const afterStrength = await cdp.evaluate(`Number(Array.from(document.querySelectorAll('aside .text-rose-400')).find(el => el.textContent.trim() === '力量')?.parentElement.querySelector('.font-bold')?.textContent)`);
    if (!(afterStrength > beforeStrength)) issues.push(`Lethal Pride should increase Strength at the allocated socket (${beforeStrength} -> ${afterStrength})`);
    const equipped = await cdp.evaluate(`(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build; return { id: b.tree.socketedJewels[${socket}], allocated: b.tree.allocatedNodeIds.includes(${socket}) }; })()`);
    if (!equipped.allocated) issues.push('Equipped Timeless socket was not allocated');
    // Exercise socket-specific R2 hydration, then reload the shard in a fresh worker.
    const shardRequests = [];
    await cdp.send('Network.enable');
    cdp.on('Network.responseReceived', event => {
      if (event.response.url.includes('/api/timeless-lut/')) shardRequests.push({
        url: new URL(event.response.url).pathname, status: event.response.status,
        fixture: Object.keys(event.response.headers ?? {}).some(key => key.toLowerCase() === 'x-webpob-e2e-fixture'),
      });
    });
    const selectJewel = async (key, readySelector) => {
      await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-jewel-select"]');
        el.value = ${JSON.stringify(key)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitForBrowser(cdp, `document.querySelector('[data-testid="timeless-jewel-select"]').value === ${JSON.stringify(key)} && Boolean(document.querySelector(${JSON.stringify(readySelector)}))`, `${key} controls`);
      await inspectFunctionalTab(cdp, `${key} ${viewport.name}`, issues);
      if (await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`)) issues.push(`${key} modal horizontal overflow`);
    };
    const jewelCount = await cdp.evaluate(`document.querySelector('[data-testid="timeless-jewel-select"]').options.length`);
    if (jewelCount !== 11) issues.push(`Expected all 11 Timeless jewels, got ${jewelCount}`);
    await selectJewel('gloriousVanity', '[data-testid="timeless-preset-chip"]');
    if (localFixtures) {
      await cdp.evaluate(`(() => {
        const select = document.querySelector('[data-testid="timeless-socket-select"]');
        select.value = '6230';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitForBrowser(cdp, `document.querySelector('[data-testid="timeless-socket-select"]').value === '6230'`, 'Fixture socket #6230');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-all_in_radius"]')`, 'Fixture full-radius scope');
    }
    const r2Socket = await cdp.evaluate(`Number(document.querySelector('[data-testid="timeless-socket-select"]').value)`);
    const r2Preset = localFixtures
      ? `Array.from(document.querySelectorAll('[data-testid="timeless-preset-chip"]')).find(button => button.textContent.includes('双倍伤害'))`
      : `document.querySelector('[data-testid="timeless-preset-chip"]')`;
    await setMinimumScore(1);
    await cdpClick(cdp, viewport, r2Preset, 'Timeless control');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-seed-row"]'))`, 'R2 Timeless seed search', 90_000);
    const r2Scores = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="timeless-seed-row"]'), row => Number(row.textContent.match(/得分:\\s*(-?\\d+(?:\\.\\d+)?)/)?.[1] ?? -1))`);
    if (!r2Scores.length || r2Scores.some(score => score < 1)) issues.push('Glorious Vanity results failed minimum score of 1');
    if (r2Scores.some((score, index) => index > 0 && score > r2Scores[index - 1])) issues.push('Glorious Vanity scores are not descending');
    if (await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`)) issues.push('Glorious Vanity results overflow horizontally');
    if (!await cdp.evaluate(`(${r2Preset}).getAttribute('aria-pressed') === 'true'`)) issues.push('Glorious Vanity preset is missing selected state');
    await inspectFunctionalTab(cdp, `R2 results ${viewport.name}`, issues);
    if (!await cdp.evaluate(`Boolean(document.querySelector('[data-testid="timeless-batch-trade-btn"]') && document.querySelector('[data-testid="timeless-batch-copy-btn"]') && document.querySelector('[data-testid="timeless-open-trade-btn"]') && document.querySelector('[data-testid="timeless-copy-query-btn"]'))`)) issues.push('Missing single-seed or batch official trade actions');
    const r2Seed = await cdp.evaluate(`document.querySelector('[data-testid="timeless-seed-row"] strong').textContent`);
    const r2SeedNum = Number((r2Seed || '').replace(/[^0-9]/g, ''));
    await cdp.evaluate(`(() => { window.__R2_TRADE_OPENED__ = []; const orig = window.open; window.__ORIG_OPEN__ = orig; window.open = (url, target, features) => { window.__R2_TRADE_OPENED__.push({ url: String(url || ''), target: String(target || ''), features: String(features || '') }); return null; }; })()`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-batch-trade-btn"]')`, 'Open Glorious Vanity batch trade');
    const r2Trade = await cdp.evaluate(`(() => { const item = (window.__R2_TRADE_OPENED__ || []).pop(); if (window.__ORIG_OPEN__) window.open = window.__ORIG_OPEN__; return item || null; })()`);
    if (!r2Trade?.url) {
      issues.push('Glorious Vanity batch trade click did not open official Trade URL');
    } else {
      const r2Url = new URL(r2Trade.url);
      const r2Payload = JSON.parse(r2Url.searchParams.get('q') || '{}');
      if (`${r2Url.origin}${r2Url.pathname}` !== 'https://poe.game.qq.com/trade/search') issues.push(`Glorious Vanity unexpected trade endpoint: ${r2Url.origin}${r2Url.pathname}`);
      if (r2Trade.url.length > 4600) issues.push(`Glorious Vanity Tencent trade URL exceeded 4600 chars: ${r2Trade.url.length}`);
      if (r2Payload?.query?.name !== '光彩夺目' || r2Payload?.query?.type !== '永恒珠宝') issues.push(`Glorious Vanity unexpected CN name/type: ${r2Payload?.query?.name}/${r2Payload?.query?.type}`);
      if (r2Payload?.query?.status?.option !== 'securable') issues.push(`Glorious Vanity expected Tencent securable status, got ${r2Payload?.query?.status?.option}`);
      const firstFilter = r2Payload?.query?.stats?.[0]?.filters?.[0];
      if (!firstFilter || firstFilter.id !== 'explicit.pseudo_timeless_jewel_doryani' || firstFilter.value?.min !== r2SeedNum || firstFilter.value?.max !== r2SeedNum) {
        issues.push(`Glorious Vanity trade filter mismatch: ${JSON.stringify(firstFilter)} vs seed #${r2SeedNum}`);
      }
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-equip-btn"]')`, 'Timeless control');
    await waitForBrowser(cdp, `(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
      return b.items[b.tree.socketedJewels?.[${r2Socket}]]?.name === 'Glorious Vanity'; })()`, 'R2 equipped seed', 60_000);
    const r2After = await settledCalcSnapshot(cdp);
    if (!['life', 'energyShield', 'armour', 'totalDps', 'effectiveHitPool'].some(key => r2After[key] !== after[key])) issues.push('R2 jewel equip did not change live calculation');
    if (!shardRequests.some(request => request.url.includes('/gv/socket-') && request.status === 200)) issues.push('No successful on-demand Glorious Vanity R2 shard response');
    if (IS_REMOTE_TARGET && shardRequests.some(request => request.fixture)) issues.push('Remote Timeless acceptance received fixture data');
    await selectJewel('militantFaith', '[data-testid="timeless-devotion-1"]');
    if (!await cdp.evaluate(`Boolean(document.querySelector('[data-testid="timeless-devotion-2"]'))`)) issues.push('Missing second Devotion modifier');
    await selectJewel('reclaimedMalevolence', '[data-testid="timeless-zorath-ascendancy"]');
    // Keep the equipped build in storage when switching locale, proving reload LUT hydration too.
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW` });
    await waitForBrowser(cdp, `document.documentElement?.lang === 'zh-TW' && typeof window.__WEBPOB_STATE__ === 'function' && !window.__WEBPOB_STATE__().dataLoading`, 'TW equipped build');
    await settledCalcSnapshot(cdp);
    await openTreeToolButton(cdp, viewport, 'open-timeless-finder-btn', 'Timeless control');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="timeless-preset-chip"]')) && document.querySelector('[data-testid="timeless-finder-modal"]')?.getAttribute('data-initial-synced') === 'true'`,
      'TW finder metadata',
      60_000,
    );
    await waitForBrowser(cdp, `document.querySelector('[data-testid="timeless-jewel-select"]').value === 'gloriousVanity' && Number(document.querySelector('[data-testid="timeless-socket-select"]').value) === ${r2Socket}`, 'Equipped Glorious Vanity auto-detection');
    const tw = await inspectFunctionalTab(cdp, `Timeless TW ${viewport.name}`, issues);
    if (!tw.text.includes('永恆')) issues.push('Timeless finder missing Traditional Chinese title');
    const twOverflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="timeless-finder-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
    if (twOverflow) issues.push('Traditional Chinese Timeless modal overflow');
    if (fixtureSession) issues.push(...fixtureSession.errors);
    return { socketFinder, socket, seed, before, after, beforeStrength, afterStrength, beforeJewels, equipped, r2Socket, r2Seed, r2After, shardRequests, localFixtures };
  });
}

async function verifyTimelessTradeE2E(port, viewport, builds) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Browser.grantPermissions', {
      origin: BASE_URL,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
    const poe1 =
      builds.find(entry => entry.id === 'poe1-juggernaut-heavy-strike') ??
      builds.find(entry => entry.game === 'poe1');
    if (!poe1) throw new Error('Missing PoE 1 fixture for Timeless Trade E2E');

    const installOpenSpy = async () => {
      await cdp.evaluate(`(() => {
        window.__OPENED_TRADES__ = [];
        window.open = (url, target, features) => {
          window.__OPENED_TRADES__.push({ url: String(url || ''), target: String(target || ''), features: String(features || '') });
          return null;
        };
      })()`);
    };

    const popOpenedTrade = async (label) => {
      const entry = await cdp.evaluate(`(() => (window.__OPENED_TRADES__ || []).pop() || null)()`);
      if (!entry?.url) {
        issues.push(`${label}: window.open was not called`);
        return null;
      }
      if (entry.target !== '_blank' || !entry.features.includes('noopener') || !entry.features.includes('noreferrer')) {
        issues.push(`${label}: unexpected window.open flags (${entry.target}, ${entry.features})`);
      }
      const parsedUrl = new URL(entry.url);
      const qRaw = parsedUrl.searchParams.get('q');
      let payload = null;
      try {
        payload = JSON.parse(qRaw || 'null');
      } catch {
        issues.push(`${label}: invalid JSON in trade ?q= parameter`);
      }
      return {
        ...entry,
        originPath: `${parsedUrl.origin}${parsedUrl.pathname}`,
        qRaw,
        payload,
      };
    };

    const copyAndReadClipboard = async (selector, label) => withClipboardLock(cdp, async () => {
      const sentinel = `timeless-trade-sentinel-${Date.now()}-${Math.random()}`;
      await cdp.evaluate(`navigator.clipboard.writeText(${JSON.stringify(sentinel)})`);
      await cdpClick(cdp, viewport, selector, label);
      const deadline = Date.now() + 8_000;
      let text = sentinel;
      while (Date.now() < deadline) {
        text = await cdp.evaluate('navigator.clipboard.readText()');
        if (text && text !== sentinel) break;
        await sleep(60);
      }
      if (!text || text === sentinel) {
        issues.push(`${label}: clipboard did not update`);
        return '';
      }
      return text;
    });

    const setSelect = async (selector, value) => {
      await cdp.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('Missing select: ' + ${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitForBrowser(cdp, `document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(value)}`, `${selector}=${value}`);
    };

    const setInput = async (selector, value) => {
      await cdp.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    };

    const assertNoOverflow = async (label) => {
      const ov = await cdp.evaluate(`(() => {
        const modal = document.querySelector('[data-testid="timeless-finder-modal"]');
        return {
          modal: modal ? modal.scrollWidth > modal.clientWidth : true,
          page: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        };
      })()`);
      if (ov.modal || ov.page) issues.push(`${label}: horizontal overflow on ${viewport.name} (modal=${ov.modal}, page=${ov.page})`);
    };

    const readTopSeeds = async (limit = 10) =>
      cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="timeless-seed-row"]')).slice(0, ${limit}).map(row => Number((row.querySelector('strong')?.textContent || '').replace(/[^0-9]/g, '')))`);

    const openFinderInLocale = async (locale) => {
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${poe1.pobCode.trim()}` });
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe1' && window.__WEBPOB_STATE__?.().calcReady === true && !['sample-poe1-arc', 'sample-poe2-spark'].includes(window.__WEBPOB_STATE__?.().build.id) && !window.__WEBPOB_STATE__?.().dataLoading`,
        `PoE 1 Timeless trade fixture (${locale})`,
      );
      await settledCalcSnapshot(cdp);
      await installOpenSpy();
      await openTreeToolButton(cdp, viewport, 'open-timeless-finder-btn', `Open Timeless Finder (${locale})`);
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="timeless-preset-chip"]')) && document.querySelector('[data-testid="timeless-finder-modal"]')?.getAttribute('data-initial-synced') === 'true'`,
        `Timeless presets & initial socket sync (${locale})`,
        60_000,
      );
    };

    const evidence = {};

    // ------------------------------------------------------------------
    // Scenario 1: zh-CN Lethal Pride — Tencent CN default (securable)
    // Single-seed Open Trade + Copy Query + Copy Item + Batch Open/Copy
    // ------------------------------------------------------------------
    await openFinderInLocale('zh-CN');
    const cnInit = await cdp.evaluate(`(() => {
      const realm = document.querySelector('[data-testid="timeless-trade-realm-select"]')?.value;
      const league = document.querySelector('[data-testid="timeless-trade-league-select"]')?.value;
      const conqueror = document.querySelector('[data-testid="timeless-conqueror-select"]')?.value;
      const statusSel = document.querySelector('[data-testid="timeless-trade-status-select"]');
      return {
        realm,
        league,
        conqueror,
        status: statusSel?.value,
        statusOptions: Array.from(statusSel?.options || [], o => o.value),
      };
    })()`);
    if (cnInit.realm !== 'tencent' || cnInit.league !== 'current' || cnInit.status !== 'securable' || cnInit.statusOptions.join(',') !== 'securable' || !cnInit.conqueror || cnInit.conqueror === 'any') {
      issues.push(`zh-CN initial trade defaults mismatch: ${JSON.stringify(cnInit)}`);
    }
    const lpConqueror = cnInit.conqueror || 'Kaom';
    const lpConquerorStatId = `explicit.pseudo_timeless_jewel_${lpConqueror.toLowerCase()}`;
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-all_in_radius"]')`, 'Lethal Pride all_in_radius scope');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-preset-chip"]')`, 'Lethal Pride preset search');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-seed-row"]').length >= 10`, 'Lethal Pride 10+ seed rows', 90_000);
    await assertNoOverflow('zh-CN Lethal Pride results');
    const lpSeeds = await readTopSeeds(10);

    // Single-seed Open Trade
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-open-trade-btn"]')`, 'Lethal Pride single-seed open trade');
    const lpSingle = await popOpenedTrade('Lethal Pride CN single');
    if (lpSingle?.payload) {
      if (lpSingle.originPath !== 'https://poe.game.qq.com/trade/search') issues.push(`Lethal Pride CN single wrong base: ${lpSingle.originPath}`);
      if (lpSingle.url.length > 4600) issues.push(`Lethal Pride CN single exceeded 4600 chars: ${lpSingle.url.length}`);
      if (lpSingle.payload.query?.name !== '致命的骄傲' || lpSingle.payload.query?.type !== '永恒珠宝') {
        issues.push(`Lethal Pride CN name/type mismatch: ${lpSingle.payload.query?.name}/${lpSingle.payload.query?.type}`);
      }
      if (lpSingle.payload.query?.status?.option !== 'securable') {
        issues.push(`Lethal Pride CN single status mismatch: ${lpSingle.payload.query?.status?.option}`);
      }
      if (lpSingle.payload.sort?.price !== 'asc') issues.push('Lethal Pride CN single missing sort.price=asc');
      const f = lpSingle.payload.query?.stats?.[0]?.filters;
      if (!Array.isArray(f) || f.length !== 1 || f[0].id !== lpConquerorStatId || f[0].value?.min !== lpSeeds[0] || f[0].value?.max !== lpSeeds[0]) {
        issues.push(`Lethal Pride CN single filter mismatch: ${JSON.stringify(f)} vs ${lpConquerorStatId} #${lpSeeds[0]}`);
      }
    }

    // Single-seed Copy Query must match opened ?q= JSON verbatim
    const lpSingleCopied = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-copy-query-btn"]')`, 'Lethal Pride single copy query');
    if (lpSingle?.qRaw && lpSingleCopied !== lpSingle.qRaw) {
      issues.push('Lethal Pride CN single copied JSON does not match opened Trade URL ?q=');
    }

    // Single-seed Copy Item Text
    const lpItemText = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-copy-item-btn"]')`, 'Lethal Pride copy item text');
    if (!lpItemText.includes('Rarity: UNIQUE') || !lpItemText.includes('Lethal Pride') || !lpItemText.includes(`Commanded leadership over ${lpSeeds[0]} warriors under ${lpConqueror}`)) {
      issues.push(`Lethal Pride copied item text mismatch for ${lpConqueror} seed #${lpSeeds[0]}`);
    }

    // Batch Open Trade + Batch Copy Query (Tencent CN Current League)
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-batch-trade-btn"]')`, 'Lethal Pride CN batch open trade');
    const lpBatchCn = await popOpenedTrade('Lethal Pride CN batch');
    const lpBatchCnCopied = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-batch-copy-btn"]')`, 'Lethal Pride CN batch copy query');
    if (lpBatchCn?.payload) {
      if (lpBatchCn.originPath !== 'https://poe.game.qq.com/trade/search') issues.push(`Lethal Pride CN batch wrong base: ${lpBatchCn.originPath}`);
      if (lpBatchCn.url.length > 4600) issues.push(`Lethal Pride CN batch exceeded 4600 chars: ${lpBatchCn.url.length}`);
      if (lpBatchCn.qRaw !== lpBatchCnCopied) issues.push('Lethal Pride CN batch copied JSON does not match opened URL ?q=');
      const batchFilters = lpBatchCn.payload.query?.stats?.[0]?.filters || [];
      const emittedSeeds = batchFilters.map(item => item.value?.min);
      if (batchFilters.length < 1 || batchFilters.length > 10 || JSON.stringify(emittedSeeds) !== JSON.stringify(lpSeeds.slice(0, batchFilters.length))) {
        issues.push(`Lethal Pride CN batch seeds mismatch: emitted=${JSON.stringify(emittedSeeds)} vs dom=${JSON.stringify(lpSeeds)}`);
      }
      evidence.lethalPrideCnBatch = { urlLen: lpBatchCn.url.length, includedSeeds: batchFilters.length };
    }

    // ------------------------------------------------------------------
    // Scenario 2: Switch to International + Standard + Online Only + Any Conqueror
    // ------------------------------------------------------------------
    await setSelect('[data-testid="timeless-trade-realm-select"]', 'intl');
    const intlSwitch = await cdp.evaluate(`(() => {
      const s = document.querySelector('[data-testid="timeless-trade-status-select"]');
      return { status: s?.value, options: Array.from(s?.options || [], o => o.value) };
    })()`);
    if (intlSwitch.status !== 'any' || intlSwitch.options.join(',') !== 'any,securable,online') {
      issues.push(`Switching realm to intl did not reset status to any/securable/online: ${JSON.stringify(intlSwitch)}`);
    }
    await setSelect('[data-testid="timeless-trade-league-select"]', 'standard');
    await setSelect('[data-testid="timeless-trade-status-select"]', 'online');
    await setSelect('[data-testid="timeless-conqueror-select"]', 'any');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-search-btn"]')`, 'Lethal Pride any-conqueror search');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-seed-row"]').length >= 10`, 'Lethal Pride any-conqueror rows', 90_000);
    const lpAnySeeds = await readTopSeeds(10);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-batch-trade-btn"]')`, 'Lethal Pride Intl Standard Online batch open');
    const lpBatchIntl = await popOpenedTrade('Lethal Pride Intl batch');
    const lpBatchIntlCopied = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-batch-copy-btn"]')`, 'Lethal Pride Intl batch copy');
    if (lpBatchIntl?.payload) {
      if (lpBatchIntl.originPath !== 'https://www.pathofexile.com/trade/search/Standard') {
        issues.push(`Lethal Pride Intl Standard wrong base: ${lpBatchIntl.originPath}`);
      }
      if (lpBatchIntl.payload.query?.status?.option !== 'online') {
        issues.push(`Lethal Pride Intl status expected online, got ${lpBatchIntl.payload.query?.status?.option}`);
      }
      if (lpBatchIntl.payload.query?.name !== 'Lethal Pride' || lpBatchIntl.payload.query?.type !== 'Timeless Jewel') {
        issues.push(`Lethal Pride Intl name/type mismatch: ${lpBatchIntl.payload.query?.name}/${lpBatchIntl.payload.query?.type}`);
      }
      if (lpBatchIntl.qRaw !== lpBatchIntlCopied) issues.push('Lethal Pride Intl batch clipboard mismatch');
      const intlFilters = lpBatchIntl.payload.query?.stats?.[0]?.filters || [];
      const conquerorSet = [...new Set(intlFilters.map(f => f.id))].sort();
      if (intlFilters.length !== lpAnySeeds.length * 3 || conquerorSet.join(',') !== 'explicit.pseudo_timeless_jewel_akoya,explicit.pseudo_timeless_jewel_kaom,explicit.pseudo_timeless_jewel_rakiata') {
        issues.push(`Lethal Pride Intl any-conqueror filter mismatch: count=${intlFilters.length}, conquerors=${conquerorSet.join(',')}`);
      }
      evidence.lethalPrideIntlAnyBatch = { filters: intlFilters.length, status: lpBatchIntl.payload.query.status.option };
    }

    // ------------------------------------------------------------------
    // Scenario 3: Militant Faith — Tencent CN + Standard (/永久) + Securable
    // + Any Conqueror + 2 Distinct Devotion Variants + 4600-char Packing
    // ------------------------------------------------------------------
    await setSelect('[data-testid="timeless-jewel-select"]', 'militantFaith');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-devotion-1"]') && document.querySelector('[data-testid="timeless-devotion-2"]'))`, 'Militant Faith Devotion selects');
    await setSelect('[data-testid="timeless-trade-realm-select"]', 'tencent');
    const backCnStatus = await cdp.evaluate(`(() => {
      const s = document.querySelector('[data-testid="timeless-trade-status-select"]');
      return { status: s?.value, options: Array.from(s?.options || [], o => o.value) };
    })()`);
    if (backCnStatus.status !== 'securable' || backCnStatus.options.join(',') !== 'securable') {
      issues.push(`Switching realm back to tencent did not lock status to securable: ${JSON.stringify(backCnStatus)}`);
    }
    await setSelect('[data-testid="timeless-conqueror-select"]', 'any');
    await setSelect('[data-testid="timeless-devotion-1"]', '2');
    await setSelect('[data-testid="timeless-devotion-2"]', '7');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-all_in_radius"]')`, 'Militant Faith all_in_radius scope');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-preset-chip"]')`, 'Militant Faith preset search');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-seed-row"]').length >= 10`, 'Militant Faith 10+ seed rows', 90_000);
    await assertNoOverflow('zh-CN Militant Faith Devotion results');
    const mfSeeds = await readTopSeeds(10);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-batch-trade-btn"]')`, 'Militant Faith CN Standard Devotion batch open');
    const mfBatch = await popOpenedTrade('Militant Faith CN Standard Devotion batch');
    const mfBatchCopied = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-batch-copy-btn"]')`, 'Militant Faith CN Standard Devotion batch copy');
    if (mfBatch?.payload) {
      if (mfBatch.originPath !== 'https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85') {
        issues.push(`Militant Faith CN Standard wrong base: ${mfBatch.originPath}`);
      }
      if (mfBatch.url.length > 4600) {
        issues.push(`Militant Faith CN Standard batch exceeded 4600-char limit: ${mfBatch.url.length}`);
      }
      if (mfBatch.qRaw !== mfBatchCopied) issues.push('Militant Faith CN batch clipboard mismatch');
      if (mfBatch.payload.query?.name !== '好战的信仰' || mfBatch.payload.query?.type !== '永恒珠宝' || mfBatch.payload.query?.status?.option !== 'securable') {
        issues.push(`Militant Faith CN header mismatch: ${JSON.stringify(mfBatch.payload.query)}`);
      }
      const stats = mfBatch.payload.query?.stats || [];
      const seedFilters = stats[0]?.filters || [];
      const includedCount = seedFilters.length / 3;
      const mfConquerors = [...new Set(seedFilters.map(f => f.id))].sort();
      if (
        stats.length !== 2 ||
        seedFilters.length % 3 !== 0 ||
        includedCount < 1 ||
        includedCount >= 10 ||
        mfConquerors.join(',') !== 'explicit.pseudo_timeless_jewel_avarius,explicit.pseudo_timeless_jewel_dominus,explicit.pseudo_timeless_jewel_maxarius'
      ) {
        issues.push(`Militant Faith CN batch conqueror/packing mismatch: len=${seedFilters.length}, conquerors=${mfConquerors.join(',')}`);
      }
      const packedSeeds = Array.from({ length: Math.floor(includedCount) }, (_, idx) => seedFilters[idx * 3]?.value?.min);
      if (JSON.stringify(packedSeeds) !== JSON.stringify(mfSeeds.slice(0, packedSeeds.length))) {
        issues.push(`Militant Faith CN packed seed rank mismatch: ${JSON.stringify(packedSeeds)} vs ${JSON.stringify(mfSeeds)}`);
      }
      const devGroup = stats[1];
      if (
        devGroup?.type !== 'and' ||
        JSON.stringify(devGroup?.filters) !== JSON.stringify([
          { id: 'explicit.stat_2566390555', disabled: false },
          { id: 'explicit.stat_1910205563', disabled: false },
        ])
      ) {
        issues.push(`Militant Faith CN Devotion AND filter mismatch: ${JSON.stringify(devGroup)}`);
      }
      evidence.militantFaithCnDevotionBatch = { urlLen: mfBatch.url.length, includedSeeds: includedCount, devotionCount: devGroup?.filters?.length ?? 0 };
    }

    // ------------------------------------------------------------------
    // Scenario 4: English Locale (/?lang=en) — Default Intl + Brutal Restraint,
    // Elegant Hubris (step 20), and Heroic Tragedy
    // ------------------------------------------------------------------
    await openFinderInLocale('en');
    const enInit = await cdp.evaluate(`({
      realm: document.querySelector('[data-testid="timeless-trade-realm-select"]')?.value,
      league: document.querySelector('[data-testid="timeless-trade-league-select"]')?.value,
      status: document.querySelector('[data-testid="timeless-trade-status-select"]')?.value,
    })`);
    if (enInit.realm !== 'intl' || enInit.league !== 'current' || enInit.status !== 'any') {
      issues.push(`en initial trade defaults mismatch: ${JSON.stringify(enInit)}`);
    }
    const intlJewelChecks = [
      { key: 'brutalRestraint', conqueror: 'Asenath', name: 'Brutal Restraint', statId: 'explicit.pseudo_timeless_jewel_asenath', min: 500, max: 8000, step: 1 },
      { key: 'elegantHubris', conqueror: 'Caspiro', name: 'Elegant Hubris', statId: 'explicit.pseudo_timeless_jewel_caspiro', min: 2000, max: 160000, step: 20 },
      { key: 'heroicTragedy', conqueror: 'Vorana', name: 'Heroic Tragedy', statId: 'explicit.pseudo_timeless_jewel_vorana', min: 100, max: 8000, step: 1 },
    ];
    for (const spec of intlJewelChecks) {
      await setSelect('[data-testid="timeless-jewel-select"]', spec.key);
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-preset-chip"]'))`, `${spec.key} presets`);
      await setSelect('[data-testid="timeless-conqueror-select"]', spec.conqueror);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-scope-all_in_radius"]')`, `${spec.key} all_in_radius`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-preset-chip"]')`, `${spec.key} preset search`);
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-seed-row"]').length >= 1`, `${spec.key} seed results`, 90_000);
      await assertNoOverflow(`en ${spec.key} results`);
      const [topSeed] = await readTopSeeds(1);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-open-trade-btn"]')`, `${spec.key} single-seed open trade`);
      const opened = await popOpenedTrade(`en ${spec.key} single`);
      if (opened?.payload) {
        if (opened.originPath !== 'https://www.pathofexile.com/trade/search') issues.push(`en ${spec.key} wrong base: ${opened.originPath}`);
        if (opened.payload.query?.name !== spec.name || opened.payload.query?.type !== 'Timeless Jewel' || opened.payload.query?.status?.option !== 'any') {
          issues.push(`en ${spec.key} header mismatch: ${JSON.stringify(opened.payload.query)}`);
        }
        const f = opened.payload.query?.stats?.[0]?.filters?.[0];
        if (!f || f.id !== spec.statId || f.value?.min !== topSeed || f.value?.max !== topSeed || topSeed < spec.min || topSeed > spec.max || (topSeed - spec.min) % spec.step !== 0) {
          issues.push(`en ${spec.key} filter/seed invariant failed: ${JSON.stringify(f)} vs #${topSeed}`);
        }
        if (spec.key === 'brutalRestraint') {
          const copied = await copyAndReadClipboard(`document.querySelector('[data-testid="timeless-copy-query-btn"]')`, 'Brutal Restraint copy query');
          if (copied !== opened.qRaw) issues.push('en Brutal Restraint copied JSON mismatch');
        }
        evidence[spec.key] = { seed: topSeed, conqueror: spec.conqueror };
      }
    }

    // ------------------------------------------------------------------
    // Scenario 5: Traditional Chinese (/?lang=zh-TW) — Exact Seed Trade
    // Default Intl -> Switch to Tencent CN (auto securable)
    // ------------------------------------------------------------------
    await openFinderInLocale('zh-TW');
    await inspectFunctionalTab(cdp, `Timeless Trade TW ${viewport.name}`, issues);
    await assertNoOverflow('zh-TW Timeless Trade initial');
    await setSelect('[data-testid="timeless-jewel-select"]', 'militantFaith');
    await setInput('[data-testid="timeless-exact-seed-input"]', '2000');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-search-btn"]')`, 'TW Militant Faith exact seed 2000');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="timeless-seed-row"]').length === 1`, 'TW exact seed row', 60_000);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-open-trade-btn"]')`, 'TW Militant Faith Intl open trade');
    const twIntl = await popOpenedTrade('zh-TW Militant Faith Intl');
    if (twIntl?.payload) {
      if (twIntl.originPath !== 'https://www.pathofexile.com/trade/search' || twIntl.payload.query?.name !== 'Militant Faith' || twIntl.payload.query?.status?.option !== 'any') {
        issues.push(`zh-TW Intl trade mismatch: ${twIntl.originPath} / ${JSON.stringify(twIntl.payload.query)}`);
      }
      const f = twIntl.payload.query?.stats?.[0]?.filters?.[0];
      if (!f || f.value?.min !== 2000 || f.value?.max !== 2000) issues.push(`zh-TW Intl seed filter mismatch: ${JSON.stringify(f)}`);
    }
    await setSelect('[data-testid="timeless-trade-realm-select"]', 'tencent');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-open-trade-btn"]')`, 'TW Militant Faith Tencent CN open trade');
    const twCn = await popOpenedTrade('zh-TW Militant Faith Tencent CN');
    if (twCn?.payload) {
      if (twCn.originPath !== 'https://poe.game.qq.com/trade/search' || twCn.payload.query?.name !== '好战的信仰' || twCn.payload.query?.type !== '永恒珠宝' || twCn.payload.query?.status?.option !== 'securable') {
        issues.push(`zh-TW Tencent CN trade mismatch: ${twCn.originPath} / ${JSON.stringify(twCn.payload.query)}`);
      }
      const f = twCn.payload.query?.stats?.[0]?.filters?.[0];
      if (!f || f.value?.min !== 2000 || f.value?.max !== 2000) issues.push(`zh-TW Tencent CN seed filter mismatch: ${JSON.stringify(f)}`);
    }

    return evidence;
  });
}

async function setMobileMenu(cdp, viewport, open) {
  if (!viewport.mobile) return;
  const locator = `document.querySelector('header button[aria-expanded][aria-label="打开菜单"], header button[aria-expanded][aria-label="打開菜單"], header button[aria-expanded][aria-label="打開選單"], header button[aria-expanded][aria-label="開啟選單"], header button[aria-expanded][aria-label="Open menu"]')`;
  const expanded = await cdp.evaluate(`(${locator})?.getAttribute('aria-expanded')`);
  if (expanded == null) throw new Error('Mobile menu toggle missing');
  if ((expanded === 'true') !== open) await cdpClick(cdp, viewport, locator, open ? 'Open mobile menu' : 'Close mobile menu');
}

async function verifyCharacterUrlRejection(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const badUrl = 'https://poe.ninja/poe2/builds/example/character/ExampleAccount/ExampleHero';
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN&import=${encodeURIComponent(badUrl)}` });
    const alert = await waitForBrowser(cdp, `document.querySelector('[role="alert"]')?.textContent`, 'unsupported URL alert');
    if (!alert.includes('Copy PoB code')) throw new Error('URL rejection lacks actionable Copy PoB code guidance: ' + alert);
    if (await cdp.evaluate(`document.body.innerText.includes('已从分享链接加载')`)) throw new Error('Unsupported URL showed success toast');
    await setMobileMenu(cdp, viewport, true);
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('header button')).find(b => b.getClientRects().length && /^(PoE 2|流放之路 2)$/.test(b.textContent.trim()))`, 'PoE 2 game switch');
    await setMobileMenu(cdp, viewport, false);
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.game === 'poe2' && !window.__WEBPOB_STATE__().dataLoading`, 'PoE 2 game');
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Import tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('main textarea:not([readonly])'))`, 'import input');
    await fillControl(cdp, `document.querySelector('main textarea:not([readonly])')`, badUrl);
    await cdpClick(cdp, viewport, mainButton('导入 BD'), 'Submit unsupported URL');
    await waitForBrowser(cdp, `document.querySelector('main')?.innerText.includes('Copy PoB code')`, 'import rejection guidance');
    const state = await cdp.evaluate(`window.__WEBPOB_STATE__()`);
    if (state.build.game !== 'poe2') throw new Error('Rejected URL changed game to ' + state.build.game);
    if (await cdp.evaluate(`document.querySelector('main').innerText.includes('BD 导入成功')`)) throw new Error('Rejected URL showed import success');
    await inspectFunctionalTab(cdp, `URL rejection ${viewport.name}`, issues);
    return { game: state.build.game, alert };
  });
}

async function verifySimplifiedItemPaste(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'CN sample build');
    await cdpClick(cdp, viewport, navButton('装备'), 'CN Items tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('main textarea'))`, 'CN item input');
    await unequipChest(cdp, viewport);
    const before = await settledCalcSnapshot(cdp);
    const item = ['物品种类: 胸甲', '稀有度: 稀有', '苍穹 守护者', '符文冠军胸甲', '--------',
      '品质: +20% (augmented)', '护甲值: 850 (augmented)', '能量护盾: 520 (augmented)', '--------',
      '需求:', '等级: 78', '力量: 112', '智慧: 112', '--------', '+45 生命上限 (rune)', '--------',
      '+115 生命上限', '火焰和闪电抗性 +38%', '力量和智慧 +26', '该装备的护甲提高 85%',
      '法术伤害提高 48%', '获得相当于伤害 15% 的额外闪电伤害'].join('\n');
    await fillControl(cdp, `document.querySelector('main textarea')`, item);
    await cdpClick(cdp, viewport, mainButton('解析并穿戴'), 'CN parse and equip');
    await waitForBrowser(cdp, `document.querySelector('main').innerText.includes('词缀已生效')`, 'CN applied modifiers');
    const after = await settledCalcSnapshot(cdp);
    for (const [stat, delta] of [['life', 100], ['energyShield', 400], ['armour', 500]])
      if (!(after[stat] > before[stat] + delta)) throw new Error(`CN chest ${stat}: ${before[stat]} -> ${after[stat]}, expected gain >${delta}`);
    if (!(after.totalDps > before.totalDps * 1.1)) throw new Error(`CN chest DPS: ${before.totalDps} -> ${after.totalDps}, expected >10% gain`);
    await inspectFunctionalTab(cdp, `CN item paste ${viewport.name}`, issues);
    return { before, after };
  });
}

async function verifyDesktopClipboard(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1.25, mobile: false });
    await cdp.send('Browser.grantPermissions', { origin: BASE_URL, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady && Boolean(document.querySelector('canvas'))`, 'canvas and build');
    await sleep(500);
    const canvasSnapshot = `(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('Missing tree canvas');
      const rect = canvas.getBoundingClientRect(), ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Missing 2D canvas context');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 0;
      for (let i = 0; i < data.length; i += 64) hash = (Math.imul(hash, 31) + data[i] + data[i + 1] + data[i + 2]) >>> 0;
      return { hash, width: canvas.width, rectWidth: rect.width, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`;
    const before = await cdp.evaluate(canvasSnapshot);
    if (before.width < Math.floor(before.rectWidth * 1.2)) throw new Error('Canvas backing size does not reflect 1.25x DPR');
    await cdp.evaluate(`void document.addEventListener('wheel', event => {
      window.__wheelProbe = { trusted: event.isTrusted, prevented: event.defaultPrevented };
    }, { once: true })`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: before.x, y: before.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: before.x, y: before.y, deltaX: 0, deltaY: -240 });
    await waitForBrowser(cdp, `(${canvasSnapshot}).hash !== ${before.hash}`, 'real wheel to change canvas pixels');
    const zoomed = await cdp.evaluate(canvasSnapshot);
    const wheel = await cdp.evaluate(`window.__wheelProbe`);
    if (!wheel?.trusted || !wheel.prevented) throw new Error('Real canvas wheel must prevent default page scrolling: ' + JSON.stringify(wheel));
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Clipboard Import tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('main textarea'))`, 'export panel');
    const clipboard = [];
    for (const label of ['复制分享码', '复制直达链接']) {
      const text = await withClipboardLock(cdp, async () => {
        await cdp.evaluate(`navigator.clipboard.writeText('webpob-e2e-clipboard-sentinel')`);
        // Retain the actual clicked button so the feedback assertion cannot match its sibling.
        await cdp.evaluate(`void (window.__clipboardButton = (${mainButton(label)}))`);
        await cdpClick(cdp, viewport, `window.__clipboardButton`, label);
        await waitForBrowser(cdp, `window.__clipboardButton.textContent.includes('已复制') || window.__clipboardButton.textContent.includes('Copied')`, label + ' copied feedback');
        return await cdp.evaluate(`navigator.clipboard.readText()`);
      });
      if (!text?.trim()) throw new Error(label + ' wrote an empty clipboard');
      const code = label === '复制直达链接' ? new URL(text).hash.replace(/^#pob=/, '') : text;
      if (label === '复制直达链接' && !text.includes('#pob=')) throw new Error('Clipboard URL missing #pob=');
      const xml = inflateSync(Buffer.from(decodeURIComponent(code), 'base64url')).toString('utf8');
      if (!/<PathOfBuilding2?\b[^>]*>/.test(xml) || !/<\/PathOfBuilding2?>/.test(xml) || !/<Build\b/.test(xml))
        throw new Error(label + ' clipboard payload is not valid PoB XML');
      const validXml = await cdp.evaluate(`(() => {
        const doc = new DOMParser().parseFromString(${JSON.stringify(xml)}, 'application/xml');
        return !doc.querySelector('parsererror') && /^PathOfBuilding2?$/.test(doc.documentElement.tagName) && Boolean(doc.querySelector('Build'));
      })()`);
      if (!validXml) throw new Error(label + ' clipboard XML failed structural parsing');
      clipboard.push({ label, characters: text.length, xmlRoot: xml.match(/<PathOfBuilding2?\b/)?.[0] });
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="character-import-panel"] button[aria-pressed="false"]')`, 'Tencent realm');
    await fillControl(cdp, `Array.from(document.querySelectorAll('main input[type="text"]')).find(el => el.placeholder.includes('账号名'))`, 'ExampleAccount#1234');
    await fillControl(cdp, `Array.from(document.querySelectorAll('main input[type="text"]')).find(el => el.placeholder.includes('角色名'))`, 'ExampleHero');
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('main details summary')).find(el => el.textContent.includes('免代理直连'))`, 'CN direct JSON guidance');
    const directLinkCount = await cdp.evaluate(`document.querySelectorAll('main a[href*="poe.game.qq.com/character-window/"]').length`);
    if (directLinkCount < 2) throw new Error('Expected both Tencent direct JSON links, got ' + directLinkCount);
    await inspectFunctionalTab(cdp, 'HiDPI clipboard and CN guidance', issues);
    return { before, zoomed, wheel, clipboard, directLinkCount };
  });
}

// Build an offline, reproducible real-node fixture from the public data contract.
// Its main allocation belongs to Witch, with no Mercenary-start neighbors. A
// weapon-set-only articulation connects shared descendants, and two anoints are isolated.
function foreignStartFixture() {
  const tree = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/data/poe2-tree-0_5.json'), 'utf8'));
  const nodes = new Map(tree.nodes.map(node => [node.id, node]));
  const mercenary = nodes.get(50986), witch = nodes.get(54447);
  if (!mercenary || !witch) throw new Error('Foreign-start fixture class roots missing');
  const main = new Set([witch.id]), queue = [witch.id];
  for (let head = 0; head < queue.length && main.size < 115; head++) {
    for (const id of nodes.get(queue[head]).adj) {
      const node = nodes.get(id);
      if (!node || node.asc || node.k === 'start' || mercenary.adj.includes(id) || main.has(id)) continue;
      main.add(id); queue.push(id);
      if (main.size === 115) break;
    }
  }
  const uniqueName = node => tree.nodes.filter(other => [other.en, ...(other.st || [])].join(' ').toLowerCase().includes(node.en.toLowerCase())).length === 1;
  const mainLeaf = tree.nodes.find(node => main.has(node.id) && node.k === 'n' && node.adj.length === 1 &&
    node.st?.some(stat => /maximum Life/.test(stat)) && uniqueName(node));
  if (!mainLeaf || main.size < 105) throw new Error('Missing unique Life leaf in rich foreign-start tree');
  const ascendancyLeaf = nodes.get(14429);
  const asc = [55536, 34882, 11641, 45248, ascendancyLeaf.id, 3084, 30996, 53762];
  if (asc.some(id => nodes.get(id)?.asc !== 'Gemling Legionnaire') || ascendancyLeaf.adj.length !== 1 || !uniqueName(ascendancyLeaf))
    throw new Error('Invalid Gemling leaf or ascendancy fixture');
  // Pick a main-tree articulation with descendants: removing it from the shared
  // list must require the weapon-set bridge to preserve connectivity.
  const reachable = excluded => {
    const seen = new Set([witch.id]), q = [witch.id];
    for (let i = 0; i < q.length; i++) for (const id of nodes.get(q[i]).adj)
      if (id !== excluded && main.has(id) && !seen.has(id)) { seen.add(id); q.push(id); }
    return seen;
  };
  const bridge = queue.find(id => id !== witch.id && id !== mainLeaf.id && reachable(id).has(mainLeaf.id) && reachable(id).size < main.size - 3);
  if (!bridge) throw new Error('Missing weapon-set articulation bridge');
  const pruneProbe = queue.map(id => nodes.get(id)).find(node => node.id !== witch.id && node.id !== bridge &&
    Math.abs((node.x - mainLeaf.x) * 0.22) < 170 && Math.abs((node.y - mainLeaf.y) * 0.22) < 200 &&
    reachable(node.id).has(bridge) && reachable(node.id).size < main.size - 3);
  if (!pruneProbe) throw new Error('Missing visible foreign-root branch pruning probe');
  const probeRemoved = queue.filter(id => !reachable(pruneProbe.id).has(id));
  const ws1 = [bridge];
  main.delete(bridge);
  const isolated = [];
  const full = new Set([...main, ...ws1, ...asc]);
  for (const node of tree.nodes) {
    if (isolated.length === 2) break;
    if (node.k !== 'n' || node.asc || full.has(node.id) || mercenary.adj.includes(node.id) || node.adj.some(id => full.has(id))) continue;
    isolated.push(node.id); full.add(node.id);
  }
  if (isolated.length !== 2 || mercenary.adj.some(id => full.has(id))) throw new Error('Foreign-start fixture isolation failed');
  const allocated = [...main, ...asc, ...isolated];
  // Grant the foreign start through a reusable modifier, so CalcSetup's orphan
  // validation also recognizes the imported allocation as a legitimate tree.
  const item = ['Rarity: RARE', 'Foreign-start Regression', 'Stellar Amulet', 'Implicits: 0',
    "Can Allocate Passives from the Witch's starting point", ...isolated.map(id => 'Allocates ' + nodes.get(id).en)].join('\n');
  const xml = `<PathOfBuilding2><Build level="90" className="Mercenary" ascendClassName="Gemling Legionnaire" ascendancyName="Gemling Legionnaire" buildName="Foreign-start regression" activeWeaponSet="1"/><Tree activeSpec="1"><Spec treeVersion="0_5" nodes="${[...allocated, ...ws1].join(',')}" weaponSet1Nodes="${ws1}" weaponSet2Nodes=""><WeaponSet1 nodes="${ws1}"/></Spec></Tree><Items activeItemSet="1"><Item id="1">${item}</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items><Skills/><Config/><Notes>Deterministic anti-wipe regression</Notes></PathOfBuilding2>`;
  return { code: deflateSync(xml).toString('base64url'), allocated, isolated, ws1, mainLeaf, ascendancyLeaf, pruneProbe, probeRemoved };
}

async function verifyForeignTree(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const fixture = foreignStartFixture();
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${fixture.code}` });
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady === true && window.__WEBPOB_STATE__().build.classId === 'Mercenary' && window.__WEBPOB_STATE__().build.allocatedNodeCount >= 100`, 'foreign-start Gemling import');
    const snapshot = () => cdp.evaluate(`({ state: window.__WEBPOB_STATE__(), tree: JSON.parse(localStorage.getItem('webpob_state_v1')).build.tree })`);
    const before = await snapshot(), beforeCount = before.state.build.allocatedNodeCount;
    const expectedNodes = [...fixture.allocated, 50986]; // importer includes the primary class root
    if (beforeCount !== expectedNodes.length || !expectedNodes.every(id => before.tree.allocatedNodeIds.includes(id)))
      throw new Error(`Fixture hydration changed allocation: ${JSON.stringify(before.tree)}`);
    const undo = viewport.mobile ? `document.querySelector('[data-testid="mobile-undo-btn"]')` : `document.querySelector('button[title*="撤销"]')`;
    const assertUndo = async disabled => {
      await setMobileMenu(cdp, viewport, true);
      const actual = await cdp.evaluate(`(() => { const el = (${undo}); if (!el) throw new Error('Missing Undo button'); return el.disabled; })()`);
      if (actual !== disabled) throw new Error(`Undo disabled=${actual}, expected ${disabled}`);
    };
    await assertUndo(true);
    await setMobileMenu(cdp, viewport, false);
    const preserve = async (expected, removed = []) => {
      const current = await snapshot();
      if (current.state.build.allocatedNodeCount !== expected)
        throw new Error(`${current.state.build.allocatedNodeCount <= 10 ? 'TREE WIPE' : 'Tree allocation mismatch'}: expected allocatedNodeCount=${expected}, got ${current.state.build.allocatedNodeCount} (before=${beforeCount})`);
      for (const id of fixture.isolated) if (!current.tree.allocatedNodeIds.includes(id)) throw new Error('Isolated notable wiped: ' + id);
      if (JSON.stringify(current.tree.weaponSet1NodeIds) !== JSON.stringify(fixture.ws1)) throw new Error('Weapon-set bridge wiped');
      const expectedIds = before.tree.allocatedNodeIds.filter(id => !removed.includes(id)).sort((a, b) => a - b);
      const actualIds = [...current.tree.allocatedNodeIds].sort((a, b) => a - b);
      if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) throw new Error('Canvas changed unexpected node IDs: ' + JSON.stringify(actualIds));
      return current;
    };
    const focusNode = async node => {
      await fillControl(cdp, visible('main input[type="text"]'), node.en);
      await waitForBrowser(cdp, `Boolean(${visible('main button[data-testid="tree-search-next-btn"]')})`, 'unique search result ' + node.en);
      await cdpClick(cdp, viewport, visible('main button[data-testid="tree-search-next-btn"]'), 'Jump to ' + node.en);
      await sleep(650);
      await cdp.evaluate(`document.activeElement?.blur()`);
    };
    const clickLeaf = async node => {
      await focusNode(node);
      await cdpUnallocateCanvasNode(cdp, viewport, `document.querySelector('main canvas')`, 'Deallocate canvas leaf ' + node.en);
      await sleep(300);
    };
    await clickLeaf(fixture.ascendancyLeaf);
    const afterAsc = await preserve(beforeCount - 1, [fixture.ascendancyLeaf.id]);
    const beforeMainCalc = await settledCalcSnapshot(cdp);
    await clickLeaf(fixture.mainLeaf);
    const afterMain = await preserve(beforeCount - 2, [fixture.ascendancyLeaf.id, fixture.mainLeaf.id]);
    const afterMainCalc = await settledCalcSnapshot(cdp);
    if (!(afterMainCalc.life < beforeMainCalc.life)) throw new Error(`Life leaf #${fixture.mainLeaf.id} did not reduce Life (${beforeMainCalc.life} -> ${afterMainCalc.life})`);
    if (!viewport.mobile) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__().build.allocatedNodeCount === ${beforeCount - 1}`, 'real Ctrl+Z');
    } else {
      await assertUndo(false);
      await cdpClick(cdp, viewport, undo, 'Mobile Undo main leaf');
      await preserve(beforeCount - 1, [fixture.ascendancyLeaf.id]);
    }
    await assertUndo(false);
    await cdpClick(cdp, viewport, undo, 'Undo ascendancy leaf');
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__().build.allocatedNodeCount === ${beforeCount}`, 'Undo original allocation');
    await assertUndo(true);
    await setMobileMenu(cdp, viewport, false);
    const restored = await preserve(beforeCount);
    // Incremental pruning protects pre-existing isolated components even with
    // broken root detection. Cut a connected branch too, so removing ONLY foreign
    // roots cannot escape this regression check by treating the whole tree as isolated.
    await focusNode(fixture.mainLeaf);
    await cdpUnallocateCanvasNode(cdp, viewport, `document.querySelector('main canvas')`, 'Cut foreign-root connected branch', {
      x: (fixture.pruneProbe.x - fixture.mainLeaf.x) * 0.22,
      y: (fixture.pruneProbe.y - fixture.mainLeaf.y) * 0.22,
      modifiers: 2,
    });
    await sleep(300);
    const pruned = await preserve(beforeCount - fixture.probeRemoved.length, fixture.probeRemoved);
    await assertUndo(false);
    await cdpClick(cdp, viewport, undo, 'Undo connected branch pruning');
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__().build.allocatedNodeCount === ${beforeCount}`, 'branch Undo');
    await assertUndo(true);
    await setMobileMenu(cdp, viewport, false);
    await preserve(beforeCount);
    // The branch-cut probe is also a selectable attribute travel node. Opening
    // its picker and changing the attribute must preserve the entire branch.
    if (fixture.pruneProbe.id !== 4203 || !fixture.pruneProbe.st?.includes('+5 to any Attribute'))
      throw new Error('Attribute picker fixture no longer targets travel node #4203');
    await focusNode(fixture.mainLeaf);
    const attributeOffset = {
      x: (fixture.pruneProbe.x - fixture.mainLeaf.x) * 0.22,
      y: (fixture.pruneProbe.y - fixture.mainLeaf.y) * 0.22,
    };
    await cdpClick(cdp, viewport, `document.querySelector('main canvas')`, 'Inspect allocated attribute travel node', attributeOffset);
    await preserve(beforeCount);
    if (viewport.mobile) {
      const dexChoice = `document.querySelector('[data-testid="mobile-node-detail-card"] [data-testid="mobile-attr-choice-dex"]')`;
      await waitForBrowser(cdp, `Boolean(${dexChoice})`, 'mobile allocated attribute choices');
      await cdpClick(cdp, viewport, dexChoice, 'Choose Dexterity on mobile');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-node-detail-card"] button[aria-label*="关闭"], [data-testid="mobile-node-detail-card"] button[aria-label*="Close"]')`, 'Close mobile attribute details');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="mobile-node-detail-card"]')`, 'mobile attribute details closed');
    } else {
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-attribute-picker-modal"]'))`, 'allocated attribute picker modal');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-attr-option-dex"]')`, 'Choose Dexterity in attribute picker');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="poe2-attribute-picker-modal"]')`, 'attribute picker modal closed');
    }
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady === true && JSON.parse(localStorage.getItem('webpob_state_v1'))?.build.tree.attributeOverrides?.['4203'] === 'dex'`, 'persisted Dexterity override and recalculation');
    await preserve(beforeCount);
    if (!viewport.mobile) {
      const point = await cdp.evaluate(`(() => {
        const rect = document.querySelector('main canvas').getBoundingClientRect();
        return { x: rect.left + rect.width / 2 + ${attributeOffset.x}, y: rect.top + rect.height / 2 + ${attributeOffset.y} };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, modifiers: 0 });
      await waitForBrowser(cdp, `(() => {
        const tooltip = document.querySelector('[data-testid="tree-node-tooltip"]');
        return Boolean(tooltip && tooltip.textContent.includes('+5 敏捷') && !tooltip.textContent.includes('+5 任意属性'));
      })()`, 'attribute tooltip reflects Dexterity override');
    }
    await inspectFunctionalTab(cdp, `foreign-start Undo ${viewport.name}`, issues);
    return { beforeCount, afterAsc: afterAsc.state.build.allocatedNodeCount, afterMain: afterMain.state.build.allocatedNodeCount,
      restoredCount: restored.state.build.allocatedNodeCount, ascendancyLeaf: fixture.ascendancyLeaf.id, mainLeaf: fixture.mainLeaf.id,
      isolated: fixture.isolated, ws1: fixture.ws1, pruneProbe: fixture.pruneProbe.id,
      probeRemoved: fixture.probeRemoved, prunedCount: pruned.state.build.allocatedNodeCount, beforeMainCalc, afterMainCalc };
  });
}

async function verifyExperimentalTreeCompare(port, viewport, builds) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const requested = [];
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    cdp.on('Network.requestWillBeSent', event => requested.push(event.request.url));
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    const ready = () => waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'tree comparison calculation');
    const control = id => visible(`[data-testid="${id}"]`);
    const click = (id, label = id) => cdpClick(cdp, viewport, control(id), label);
    const press = async (key, code, windowsVirtualKeyCode) => {
      for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
    };
    const assertDefault = () => waitForBrowser(cdp, `
      window.__WEBPOB_STATE__?.().experiments?.['tree-compare'] === true &&
      Boolean(${control('tree-spec-manage-btn')}) &&
      document.querySelectorAll('[data-testid="active-experiments-badge"]').length === 0
    `, 'default tree manager without a Beta badge');
    const featureRequests = () => requested.filter(url => /TreeSpec(?:ManagerModal|CompareDrawer)-[^/]+\.js/.test(url));
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await ready();
    await assertDefault();
    if (featureRequests().length) throw new Error('Default tree downloaded comparison chunks eagerly');
    const entry = builds.find(build => build.id === 'poe2-stormweaver-spark');
    if (!entry) throw new Error('Missing real PoE 2 tree comparison fixture');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${entry.pobCode.trim()}` });
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.game === 'poe2' && !window.__WEBPOB_STATE__().build.id.startsWith('sample-')`, 'imported PoE 2 tree');
    await ready();
    await assertDefault();
    const before = await cdp.evaluate(`({ count: window.__WEBPOB_STATE__().build.allocatedNodeCount, active: Number(document.querySelector('[data-testid="tree-spec-select"]').value), specs: document.querySelector('[data-testid="tree-spec-select"]').options.length })`);
    const defaultFeatureRequests = featureRequests();
    if (defaultFeatureRequests.length) throw new Error('Build import downloaded comparison chunks eagerly');
    await click('tree-spec-manage-btn');
    await waitForBrowser(cdp, `Boolean(${control('tree-spec-manager-modal')})`, 'lazy tree manager');
    await click('tree-spec-clone-btn');
    await cdpClick(cdp, viewport, `document.querySelectorAll('[data-testid="tree-spec-rename-btn"]')[${before.specs}]`, 'Rename cloned spec');
    await cdpClick(cdp, viewport, control('tree-spec-rename-input'), 'Cloned spec title input');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2 });
    await cdp.send('Input.insertText', { text: 'Labs Clone' });
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="tree-spec-rename-input"]').form.querySelector('button[type="submit"]')`, 'Save cloned spec title');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="tree-spec-manager-modal"] button[aria-label="关闭"]')`, 'Close spec manager');
    const cloned = await cdp.evaluate(`({ title: document.querySelector('[data-testid="tree-spec-select"]').selectedOptions[0].text, count: window.__WEBPOB_STATE__().build.allocatedNodeCount })`);
    if (cloned.title !== 'Labs Clone' || cloned.count !== before.count) throw new Error('Cloned tree mismatch: ' + JSON.stringify({ before, cloned }));
    // A real allocated terminal notable changes ES/evasion/resists, independent of skill choice.
    const leafId = 49356;
    const compact = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/data/poe2-tree-0_5.json'), 'utf8'));
    const leaf = compact.nodes.find(node => node.id === leafId);
    if (!leaf) throw new Error('Missing First Principle leaf fixture');
    const leafAllocated = await cdp.evaluate(`window.__WEBPOB_STATE__().build.allocatedNodeIds.includes(${leafId})`);
    if (!leafAllocated) throw new Error('Real PoE 2 build no longer allocates the expected leaf');
    await fillControl(cdp, visible('main input[type="text"]'), leaf.en);
    await cdpClick(cdp, viewport, visible('main button[data-testid="tree-search-next-btn"]'), 'Focus allocated First Principle notable');
    await sleep(650);
    await cdp.evaluate('document.activeElement?.blur()');
    await cdpUnallocateCanvasNode(cdp, viewport, 'document.querySelector("main canvas")', 'Deallocate one real notable');
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__().build.allocatedNodeCount === ${before.count - 1}`, 'single-node deallocation');
    await ready();
    if (featureRequests().some(url => url.includes('TreeSpecCompareDrawer-')))
      throw new Error('Comparison drawer downloaded before choosing a baseline');
    await click('tree-spec-compare-select');
    // Close the platform popup, retaining focus so arrow keys change the native select.
    await press('Escape', 'Escape', 27);
    const baselineLabel = await cdp.evaluate(`Array.from(document.querySelector('[data-testid="tree-spec-compare-select"]').options).find(option => option.value === '${before.active}').text`);
    // Native select type-ahead uses real character input, including localized prefixes.
    for (const character of baselineLabel) await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: character, unmodifiedText: character, key: character });
    await press('Enter', 'Enter', 13);
    const nativeSelection = await cdp.evaluate(`({ value: document.querySelector('[data-testid="tree-spec-compare-select"]').value, focus: document.activeElement?.outerHTML.slice(0, 500), options: Array.from(document.querySelector('[data-testid="tree-spec-compare-select"]').options).map(o => ({ value: o.value, selected: o.selected })) })`);
    if (nativeSelection.value !== String(before.active)) throw new Error('Native baseline selection mismatch: ' + JSON.stringify(nativeSelection));
    await waitForBrowser(cdp, `(() => { const drawer = document.querySelector('[data-testid="tree-spec-compare-drawer"]'); return drawer && drawer.querySelectorAll('section').length > 0 && drawer.innerText.includes('需洗点 1 点'); })()`, 'real changed stats and one respec point');
    const comparison = await inspectFunctionalTab(cdp, 'tree comparison ' + viewport.name, issues);
    const drawerLayout = await cdp.evaluate(`(() => {
      const drawer = document.querySelector('[data-testid="tree-spec-compare-drawer"]').getBoundingClientRect();
      const bar = document.querySelector('[data-testid="tree-spec-bar"]').getBoundingClientRect();
      const topBar = document.querySelector('[data-testid="tree-top-bar"]')?.getBoundingClientRect();
      const camera = document.querySelector('[data-testid="tree-camera-controls"]')?.getBoundingClientRect();
      return {
        belowToolbar: Boolean(topBar) && drawer.top >= topBar.bottom,
        aboveSpecBar: drawer.bottom <= bar.top,
        clearOfCamera: !camera || camera.right <= drawer.left + 1 || camera.top >= drawer.bottom - 1,
      };
    })()`);
    if (!viewport.mobile && !drawerLayout.belowToolbar) issues.push('Comparison drawer overlaps the desktop tree top toolbar');
    if (!viewport.mobile && !drawerLayout.clearOfCamera) issues.push('Comparison drawer overlaps the desktop camera control cluster');
    if (!drawerLayout.aboveSpecBar) issues.push('Comparison drawer overlaps the bottom spec bar');
    for (const name of ['TreeSpecManagerModal', 'TreeSpecCompareDrawer'])
      if (!featureRequests().some(url => url.includes(name + '-'))) throw new Error('Missing lazy chunk ' + name);
    // A saved opt-in must be cleared even though it matches the new default.
    await cdp.evaluate(`localStorage.setItem('webpob_experiments_v1', '{"tree-compare":true}')`);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN&exp=off` });
    await ready();
    await waitForBrowser(cdp, `
      window.__WEBPOB_STATE__?.().experiments?.['tree-compare'] === false &&
      document.querySelectorAll('[data-testid="tree-spec-manage-btn"]').length === 0 &&
      document.querySelectorAll('[data-testid="tree-spec-compare-drawer"]').length === 0 &&
      document.querySelectorAll('[data-testid="active-experiments-badge"]').length === 0
    `, 'exp=off disables tree comparison');
    if (await cdp.evaluate(`localStorage.getItem('webpob_experiments_v1')`) !== null)
      throw new Error('exp=off failed to clear persisted flags');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await ready();
    await assertDefault();
    await inspectFunctionalTab(cdp, 'escape-hatch default reload ' + viewport.name, issues);
    return { defaultFeatureRequests, leafId,
      beforeCount: before.count, afterCount: before.count - 1, changedStats: comparison.text.includes('需洗点 1 点'), escapeHatchClearedStorage: true };
  });
}

async function verifyTradeWeightedSum(port, viewport, builds, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Browser.grantPermissions', { origin: BASE_URL, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    const results = [];
    for (const game of gamesForFilter(gameFilter)) {
      const entry = builds.find(b => b.id === (game === 'poe1' ? 'poe1-hierophant-spark-nova' : 'poe2-stormweaver-spark'));
      for (const locale of ['en', 'zh-CN', 'zh-TW']) {
        await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
        await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${entry.pobCode.trim()}` });
        await waitForBrowser(cdp, `document.documentElement?.lang === ${JSON.stringify(locale)} && window.__WEBPOB_STATE__?.().build.game === '${game}' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__?.().dataLoading && !['sample-poe1-arc', 'sample-poe2-spark'].includes(window.__WEBPOB_STATE__?.().build.id)`, `${game} ${locale} weighted fixture`);
        await settledCalcSnapshot(cdp);
        await cdpClick(cdp, viewport, navButton(locale === 'en' ? 'Items' : locale === 'zh-TW' ? '裝備' : '装备'), 'Weighted Items tab');
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="open-trade-weighted-btn"]'))`, 'Lazy Items tab');
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="open-trade-weighted-btn"]')`, 'Open weighted trade');
        const weightedResultsReady = mode => `(() => {
          const results = document.querySelector('[data-testid="trade-weighted-results"]');
          const status = document.querySelector('[data-testid="trade-weighted-sum-modal"] [role="status"]');
          const modeButton = document.querySelector('[data-testid="trade-weighted-mode-${mode}"]');
          const copy = document.querySelector('[data-testid="trade-weighted-copy-btn"]');
          return Boolean(results && !status && modeButton?.getAttribute('aria-pressed') === 'true' && copy && !copy.disabled);
        })()`;
        await waitForBrowser(cdp, weightedResultsReady('dps'), 'Initial marginal weights', 60_000);
        for (const mode of ['dps', 'ehp', 'balanced']) {
          const alreadySelected = await cdp.evaluate(`document.querySelector('[data-testid="trade-weighted-mode-${mode}"]')?.getAttribute('aria-pressed') === 'true'`);
          if (!alreadySelected) {
            await cdpClick(cdp, viewport, `document.querySelector('[data-testid="trade-weighted-mode-${mode}"]')`, `Weight mode ${mode}`);
            // Let React commit the mode change before polling the result. The modal
            // removes the result container while the worker calculation is pending.
            await cdp.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          }
          await waitForBrowser(cdp, weightedResultsReady(mode), `${mode} marginal weights`, 60_000);
          await inspectFunctionalTab(cdp, `${game} ${locale} weighted ${mode} ${viewport.name}`, issues);
        }
        const query = await withClipboardLock(cdp, async () => {
          await cdp.evaluate(`navigator.clipboard.writeText('weighted-query-sentinel')`);
          await cdpClick(cdp, viewport, `document.querySelector('[data-testid="trade-weighted-copy-btn"]')`, 'Copy weighted query');
          await waitForBrowser(cdp, `/Copied|已复制|已複製/.test(document.querySelector('[data-testid="trade-weighted-copy-btn"]').textContent)`, 'Weighted copy feedback');
          return JSON.parse(await cdp.evaluate('navigator.clipboard.readText()'));
        });
        if (query.query.stats[0].type !== 'weight' || !query.query.stats[0].filters.length || query.sort['statgroup.0'] !== 'desc') issues.push(`${game} invalid weighted query`);
        const overflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="trade-weighted-sum-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
        if (overflow) issues.push(`${game} weighted modal overflow`);
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await waitForBrowser(cdp, `!document.querySelector('[data-testid="trade-weighted-sum-modal"]')`, 'Weighted modal closes');
        results.push({ game, locale, statCount: query.query.stats[0].filters.length });
      }
    }
    return { results };
  });
}

async function verifyPoe2TimelessJewelFinder(port, viewport, builds) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const entry = builds.find(build => build.id === 'poe2-1_0-infernalist-minions');
    if (!entry) throw new Error('Missing PoE 2 1.0 Timeless Finder fixture');
    const byId = id => visible(`[data-testid="${id}"]`);
    const byPrefix = prefix => visible(`[data-testid^="${prefix}"]`);
    const finder = byId('poe2-timeless-finder-modal');
    const workshop = byId('poe2-jewel-workshop-modal');
    const select = async (locator, value, label) => {
      await waitForBrowser(cdp, `Array.from((${locator})?.options ?? []).some(option => !option.disabled && option.value === ${JSON.stringify(value)})`, label);
      await cdp.evaluate(`(() => {
        const el = (${locator});
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };
    const checkLayout = async (locator, label) => {
      const widths = await cdp.evaluate(`(() => {
        const modal = (${locator});
        return { scroll: modal.scrollWidth, client: modal.clientWidth };
      })()`);
      if (widths.scroll > widths.client) issues.push(`${label} horizontal overflow (${widths.scroll}/${widths.client})`);
      await inspectFunctionalTab(cdp, `${label} ${viewport.name}`, issues);
    };
    const readTrade = async (locator, root, label) => {
      const href = await waitForBrowser(cdp, `(() => {
        const href = (${locator})?.href;
        return href?.startsWith(${JSON.stringify(root)}) ? href : null;
      })()`, label);
      const query = new URL(href).searchParams.get('q');
      if (!query) throw new Error(`${label}: missing Trade2 query`);
      return { href, query };
    };
    const search = async (preset, label) => {
      const presetButton = byId(`poe2-timeless-preset-${preset}`);
      await waitForBrowser(cdp, `Boolean(${presetButton})`, `${label} preset available`);
      await cdpClick(cdp, viewport, presetButton, `${label} preset`);
      const searchButton = byId('poe2-timeless-search-btn');
      await waitForBrowser(cdp, `(${searchButton})?.disabled === false`, `${label} search available`);
      await cdpClick(cdp, viewport, searchButton, `${label} search`);
      const firstResult = byPrefix('poe2-timeless-result-');
      const seed = await waitForBrowser(cdp, `(${firstResult})?.dataset.testid.match(/-([0-9]+)$/)?.[1]`, `${label} result`, 60_000);
      await waitForBrowser(cdp, `Boolean(${byId(`poe2-timeless-impact-${seed}`)})`, `${label} impact`, 60_000);
      await checkLayout(finder, label);
      return seed;
    };

    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${entry.pobCode.trim()}` });
    await waitForBrowser(cdp, `(() => {
      const state = window.__WEBPOB_STATE__?.();
      const saved = JSON.parse(localStorage.getItem('webpob_state_v1'))?.build;
      return state?.locale === 'zh-CN' && state.build.game === 'poe2' && !state.build.id.startsWith('sample-') &&
        state.build.level === ${entry.level} && state.calcReady && !state.dataLoading && saved?.tree.treeVersion === '1_0';
    })()`, 'PoE 2 1.0 Timeless Finder build');
    await cdpClick(cdp, viewport, navButton('装备'), 'Open Items for Timeless Finder');
    const finderButton = byId('open-poe2-timeless-finder-btn');
    await waitForBrowser(cdp, `Boolean(${finderButton})`, 'Items Timeless Finder entrypoint');
    await cdpClick(cdp, viewport, finderButton, 'Open PoE 2 Timeless Jewel Finder');
    await waitForBrowser(cdp, `Boolean(${finder})`, 'PoE 2 Timeless Finder visible');
    await checkLayout(finder, 'PoE 2 Timeless Finder');
    const allInRadius = byId('poe2-timeless-scope-all');
    await waitForBrowser(cdp, `Boolean(${allInRadius})`, 'Timeless Finder scope controls');
    await cdpClick(cdp, viewport, allInRadius, 'Search all Notables in radius');
    const heroicSeed = await search('kalguur_notable35', 'Heroic Tragedy');

    const batch = byId('poe2-timeless-trade-batch-btn');
    const tencentRoot = 'https://poe.game.qq.com/trade2/search/poe2';
    const intlRoot = 'https://www.pathofexile.com/trade2/search/poe2';
    const tencent = await readTrade(batch, tencentRoot, 'Tencent batch Trade2 link');
    if (tencent.href.length > 4600 || !['explicit.stat_3418580811|', '永恒珠宝', 'securable'].every(value => tencent.query.includes(value))) {
      throw new Error('Tencent batch Trade2 query has unexpected filters, localization, status, or length');
    }
    await cdpClick(cdp, viewport, byId('poe2-timeless-trade-realm-intl'), 'Switch PoE 2 Trade2 to International');
    const intl = await readTrade(batch, intlRoot, 'International batch Trade2 link');
    if (!['Heroic Tragedy', 'Timeless Jewel'].every(value => intl.query.includes(value))) {
      throw new Error('International batch Trade2 query has unexpected jewel name or base');
    }

    const jewel = byId('poe2-timeless-jewel-select');
    await select(jewel, 'undyingHate', 'Select Undying Hate');
    const override = byId('poe2-timeless-override-0');
    const tradeNote = byId('poe2-timeless-override-trade-note');
    await waitForBrowser(cdp, `Boolean(${override} && ${tradeNote})`, 'Undying Hate override and Trade2 note');
    const overrideValue = await cdp.evaluate(`Array.from((${override}).options).find(option => option.value && !option.disabled)?.value`);
    if (!overrideValue) throw new Error('Undying Hate has no selectable desecrated override');
    await select(override, overrideValue, 'Select desecrated override');
    await cdpClick(cdp, viewport, allInRadius, 'Search all Undying Hate Notables in radius');
    const abyssSeed = await search('abyss_notable_7', 'Undying Hate');
    const socket = await cdp.evaluate(`Number((${byId('poe2-timeless-socket-select')}).value)`);
    if (!socket) throw new Error('No compatible socket selected for Undying Hate');
    const equip = byId(`poe2-timeless-equip-${abyssSeed}`);
    await waitForBrowser(cdp, `(${equip})?.disabled === false`, 'Undying Hate equip available');
    await cdpClick(cdp, viewport, equip, 'Equip Undying Hate from search results');
    await waitForBrowser(cdp, `(() => {
      const state = window.__WEBPOB_STATE__?.();
      const itemId = state?.build.socketedJewels[${socket}];
      const saved = JSON.parse(localStorage.getItem('webpob_state_v1'))?.build;
      const item = saved?.items[itemId];
      return state?.calcReady && item?.name === 'Undying Hate' &&
        item.rawText?.includes('Glorifying the defilement of ${abyssSeed} souls');
    })()`, 'Undying Hate equipped and recalculated', 60_000);
    if (await cdp.evaluate(`Boolean(${finder})`)) {
      await checkLayout(finder, 'Equipped Undying Hate Finder');
      await cdpClick(cdp, viewport, byId('poe2-timeless-finder-close'), 'Close PoE 2 Timeless Finder');
    }
    await waitForBrowser(cdp, `!(${finder})`, 'PoE 2 Timeless Finder closed');
    await inspectFunctionalTab(cdp, `Equipped Undying Hate ${viewport.name}`, issues);

    await cdpClick(cdp, viewport, byId('open-poe2-jewel-workshop-btn'), 'Open Items Jewel Workshop');
    await waitForBrowser(cdp, `Boolean(${workshop})`, 'PoE 2 Jewel Workshop visible');
    await select(byId('poe2-workshop-kind'), 'Heroic Tragedy', 'Select Heroic Tragedy in Workshop');
    await select(byId('poe2-workshop-conqueror'), 'Medved', 'Select Medved in Workshop');
    await fillControl(cdp, byId('poe2-workshop-seed'), '123');
    const handoff = byId('poe2-workshop-open-timeless-finder');
    await waitForBrowser(cdp, `Boolean(${handoff})`, 'Workshop Finder action available');
    const exactTrade = await readTrade(byId('poe2-workshop-trade-seed-link'), tencentRoot, 'Workshop exact seed Trade2 link');
    const filters = JSON.parse(exactTrade.query).query.stats[0].filters;
    if (filters.length !== 1 || filters[0].id !== 'explicit.stat_3418580811|22' || filters[0].value.min !== 123 || filters[0].value.max !== 123) {
      throw new Error('Workshop Trade2 query does not target Medved with exact seed 123');
    }
    await checkLayout(workshop, 'Timeless Jewel Workshop');
    await cdpClick(cdp, viewport, handoff, 'Transfer edited seed from Workshop to Finder');
    await waitForBrowser(cdp, `!(${workshop}) && (${jewel})?.value === 'heroicTragedy' &&
      (${byId('poe2-timeless-conqueror-select')})?.value === 'Medved' &&
      (${byId('poe2-timeless-exact-seed')})?.value === '123'`, 'Workshop opens Finder with edited seed');
    await cdpClick(cdp, viewport, byId('poe2-timeless-finder-close'), 'Close Workshop-seeded Finder');
    await waitForBrowser(cdp, `!(${finder}) && Boolean(${workshop}) &&
      (${byId('poe2-workshop-kind')})?.value === 'Heroic Tragedy' &&
      (${byId('poe2-workshop-conqueror')})?.value === 'Medved' &&
      (${byId('poe2-workshop-seed')})?.value === '123'`, 'Closing Finder returns to Workshop with unsaved edits preserved');

    return { build: entry.id, socket, heroicSeed: Number(heroicSeed), abyssSeed: Number(abyssSeed), tencentUrlLength: tencent.href.length };
  });
}

async function verifyPoe2JewelWorkshop(port, viewport, builds) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const entry = builds.find(build => build.id === 'poe2-stormweaver-spark');
    if (!entry) throw new Error('Missing PoE 2 workshop fixture');
    // Use the LuaJIT-verified Issue #16 Monk path, starting with an empty socket
    // and no Warrior allocations, so the UI must grant the alternate start itself.
    const splitGolden = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'fixtures/oracle/snapshots.json'), 'utf8'))
      .snapshots.find(snapshot => snapshot.id === 'poe2_jewel_split_personality_warrior_start');
    if (!splitGolden) throw new Error('Missing Issue #16 Split Personality golden fixture');
    const splitXml = splitGolden.xml.replace(',38646,3936,13397,1207,38323"', '"')
      .replace('<Sockets><Socket nodeId="61834" itemId="1"/></Sockets>', '<Sockets/>');
    const splitCode = deflateSync(Buffer.from(splitXml)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const splitEvidence = [];
    const variants = [
      ['Warrior', '战士', '戰士'], ['Ranger', '游侠', '遊俠'], ['Sorceress', '魔巫', '女術者'],
      ['Mercenary', '佣兵', '傭兵'], ['Templar', '圣堂武僧', '聖堂僧侶'], ['Shadow', '暗影', '暗影刺客'],
    ];
    const select = async (testId, value) => {
      await cdp.evaluate(`(() => {
        const el = document.querySelector('[data-testid="${testId}"]');
        if (!el) throw new Error('Missing selector: ${testId}');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };
    for (const locale of ['en', 'zh-CN', 'zh-TW']) {
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${entry.pobCode.trim()}` });
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.id !== 'sample-poe2-spark' && window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading`, 'PoE 2 workshop build');
      await openTreeToolButton(cdp, viewport, 'open-poe2-jewel-workshop-btn', 'Open PoE 2 workshop');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-jewel-workshop-modal"]'))`, 'Workshop dialog');
      // A real pointer click focuses the native selector; keyboard selection exercises React's real change path.
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-workshop-kind"]')`, 'Select workshop jewel');
      for (const [key, code, windowsVirtualKeyCode] of [['Home', 'Home', 36], ['Enter', 'Enter', 13]]) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
      }
      await waitForBrowser(cdp, `document.querySelector('[data-testid="poe2-workshop-worker-preview"]')?.dataset.ready === 'true'`, 'Workshop Worker preview', 60_000);
      const details = await cdp.evaluate(`(() => {
        const modal = document.querySelector('[data-testid="poe2-jewel-workshop-modal"]');
        return { overflow: modal.scrollWidth > modal.clientWidth, socket: Number(document.querySelector('[data-testid="poe2-workshop-socket"]').value),
          count: Number(document.querySelector('[data-testid="poe2-workshop-affected"]').dataset.count),
          preview: document.querySelector('[data-testid="poe2-workshop-worker-preview"]').textContent,
          kind: document.querySelector('[data-testid="poe2-workshop-kind"]').value };
      })()`);
      if (details.overflow || !details.socket || details.count <= 0 || !/DPS [+-]?[\d.]+%.*EHP [+-]?[\d.]+%/.test(details.preview)) {
        issues.push(`${locale} invalid workshop preview: ${JSON.stringify(details)}`);
      }
      if (details.kind !== 'Against the Darkness') issues.push('Native jewel selection failed');
      await inspectFunctionalTab(cdp, `Workshop ${locale} ${viewport.name}`, issues);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-workshop-equip"]')`, 'Equip workshop jewel');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="poe2-jewel-workshop-modal"]') && window.__WEBPOB_STATE__?.().build.socketedJewels[${details.socket}]?.startsWith('poe2-workshop-') && window.__WEBPOB_STATE__?.().calcReady`, 'Workshop socket equip');
      const rendered = await cdp.evaluate(`(() => { const canvas = document.querySelector('main canvas'); const itemId = window.__WEBPOB_STATE__().build.socketedJewels[${details.socket}]; const saved = JSON.parse(localStorage.getItem('webpob_state_v1')); return canvas?.width > 0 && canvas?.height > 0 && saved.build.items[itemId]?.name === 'Against the Darkness'; })()`);
      if (!rendered) issues.push(`${locale} jewel equip or canvas render missing`);
      await inspectFunctionalTab(cdp, `Equipped workshop ${locale} ${viewport.name}`, issues);

      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${splitCode}` });
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.classId === 'Monk' && window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_STATE__?.().build.allocatedNodeIds.includes(61834)`, 'Issue #16 Monk empty socket');
      await openTreeToolButton(cdp, viewport, 'open-poe2-jewel-workshop-btn', 'Open Split Personality workshop');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-workshop-kind"]'))`, 'Split Personality workshop dialog');
      const kindLabel = await cdp.evaluate(`Array.from(document.querySelector('[data-testid="poe2-workshop-kind"]').options).find(option => option.value === 'Split Personality')?.textContent`);
      if (kindLabel !== (locale === 'en' ? 'Split Personality' : '人格分裂')) throw new Error(`${locale} missing localized Split Personality choice: ${kindLabel}`);
      await select('poe2-workshop-kind', 'Split Personality');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-workshop-split-class"]'))`, 'All Split Personality class variants');
      const classOptions = await cdp.evaluate(`Array.from(document.querySelector('[data-testid="poe2-workshop-split-class"]').options).map(option => ({ value: option.value, text: option.textContent.trim() }))`);
      const expectedOptions = variants.map(v => ({ value: v[0], text: v[locale === 'en' ? 0 : locale === 'zh-TW' ? 2 : 1] }));
      if (JSON.stringify(classOptions) !== JSON.stringify(expectedOptions)) throw new Error(`${locale} Split Personality class options: ${JSON.stringify(classOptions)}`);
      for (const [className, classZh] of variants) {
        await select('poe2-workshop-split-class', className);
        await waitForBrowser(cdp, `document.querySelector('[data-testid="poe2-workshop-split-class"]').value === ${JSON.stringify(className)}`, `${className} Split Personality selection`);
        const preview = await cdp.evaluate(`document.querySelector('[data-testid="poe2-workshop-split-preview"]').textContent`);
        if (locale === 'en' ? !preview.includes(`the ${className}'s starting point`) : /Can Allocate|\[\w+\|/.test(preview) || !/[\u3400-\u9fff]/.test(preview)) {
          throw new Error(`${locale} ${className} unlocalized Split Personality preview: ${preview}`);
        }
        if (locale === 'zh-CN' && preview !== `可以从${classZh}的起点配置天赋技能`) throw new Error(`${className} preview grants the wrong localized class: ${preview}`);
        await inspectFunctionalTab(cdp, `Split Personality ${className} ${locale} ${viewport.name}`, issues);
        const overflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="poe2-jewel-workshop-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
        if (overflow) issues.push(`${locale} ${className} Split Personality modal overflow`);
      }
      await select('poe2-workshop-split-class', 'Warrior');
      await waitForBrowser(cdp, `document.querySelector('[data-testid="poe2-workshop-worker-preview"]')?.dataset.ready === 'true' && !document.querySelector('[data-testid="poe2-workshop-equip"]').disabled`, 'Split Personality Warrior preview', 60_000);
      if (await cdp.evaluate(`Number(document.querySelector('[data-testid="poe2-workshop-socket"]').value)`) !== 61834) throw new Error('Split Personality fixture selected an unexpected socket');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-workshop-equip"]')`, 'Socket Warrior Split Personality');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="poe2-jewel-workshop-modal"]') && window.__WEBPOB_STATE__?.().calcReady && (() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build; return b.items[b.tree.socketedJewels[61834]]?.name === 'Split Personality'; })()`, 'Warrior Split Personality socketed');
      const before = await cdp.evaluate(`window.__WEBPOB_STATE__().build.allocatedNodeIds`);
      if (before.includes(3936) || before.includes(47175)) throw new Error('Issue #16 fixture already contains Warrior start allocations');
      const treeLabel = locale === 'en' ? 'Tree' : locale === 'zh-TW' ? '天賦樹' : '天赋树';
      await cdpClick(cdp, viewport, navButton(treeLabel), 'Tree for Warrior neighbor allocation');
      await waitForBrowser(cdp, `Boolean(document.querySelector('main canvas'))`, 'Split Personality passive canvas');
      await fillControl(cdp, visible('main input[type="text"]'), '#3936');
      await waitForBrowser(cdp, `Boolean(${visible('main button[data-testid="tree-search-next-btn"]')})`, 'Warrior neighbor #3936 search');
      await cdpClick(cdp, viewport, visible('main button[data-testid="tree-search-next-btn"]'), 'Center Warrior Melee Damage #3936');
      await sleep(650);
      await cdp.evaluate('document.activeElement?.blur()');
      // Canvas activation invokes togglePassiveNode(3936) through the production
      // desktop click/mobile tap path, including shortest-path point accounting.
      await cdpClick(cdp, viewport, `document.querySelector('main canvas')`, 'Allocate exactly one Warrior neighbor passive');
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady && window.__WEBPOB_STATE__().build.allocatedNodeIds.includes(3936)`, 'Warrior neighbor allocated');
      const allocated = await cdp.evaluate(`window.__WEBPOB_STATE__().build.allocatedNodeIds`);
      if (allocated.length !== before.length + 1 || allocated.includes(47175) || before.some(id => !allocated.includes(id))) {
        throw new Error(`Alternate start consumed extra points: before=${JSON.stringify(before)}, after=${JSON.stringify(allocated)}`);
      }
      if (viewport.mobile) {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-node-detail-card"] button[aria-label*="关闭"], [data-testid="mobile-node-detail-card"] button[aria-label*="Close"], [data-testid="mobile-node-detail-card"] button[aria-label*="關閉"]')`, 'Close Warrior node details');
      }
      await inspectFunctionalTab(cdp, `Allocated Warrior neighbor ${locale} ${viewport.name}`, issues);
      await cdpClick(cdp, viewport, navButton(locale === 'en' ? 'Items' : locale === 'zh-TW' ? '裝備' : '装备'), 'Items to unsocket Split Personality');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="jewel-socket-row-61834"] > div.min-w-0'))`, 'Split Personality socket row');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-row-61834"] > div.min-w-0')`, 'Inspect Split Personality socket');
      await cdpClick(cdp, viewport, mainButton(locale === 'en' ? 'Unsocket' : locale === 'zh-TW' ? '取下珠寶' : '取下珠宝'), 'Unsocket Split Personality and prune orphan');
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady && !window.__WEBPOB_STATE__().build.socketedJewels[61834] && !window.__WEBPOB_STATE__().build.allocatedNodeIds.includes(3936)`, 'Removing Split Personality cascade-prunes #3936');
      const unsocketed = await cdp.evaluate(`window.__WEBPOB_STATE__().build.allocatedNodeIds`);
      if (unsocketed.length !== before.length || before.some(id => !unsocketed.includes(id)) || unsocketed.includes(47175)) {
        throw new Error(`Split Personality unsocket changed unexpected points: ${JSON.stringify(unsocketed)}`);
      }
      await inspectFunctionalTab(cdp, `Unsocketed Split Personality ${locale} ${viewport.name}`, issues);
      splitEvidence.push({ locale, variants: classOptions, socket: 61834, allocatedNeighbor: 3936,
        beforeCount: before.length, afterCount: allocated.length, unsocketedCount: unsocketed.length });
    }
    return { locales: ['en', 'zh-CN', 'zh-TW'], jewel: 'Against the Darkness', splitPersonality: splitEvidence };
  });
}

async function verifyAnointAndTattoo(port, viewport, builds, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const evidence = [];
    const visible = id => `Array.from(document.querySelectorAll('[data-testid="${id}"]')).find(el => el.getClientRects().length)`;
    const storedBuild = () => cdp.evaluate(`JSON.parse(localStorage.getItem('webpob_state_v1')).build`);
    const input = async (id, value) => {
      await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="${id}"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    };
    const fixtureIds = { poe1: 'poe1-juggernaut-heavy-strike', poe2: 'poe2-stormweaver-spark' };
    for (const game of gamesForFilter(gameFilter)) {
      const buildId = fixtureIds[game];
      const entry = builds.find(build => build.id === buildId);
      if (!entry) throw new Error('Missing anoint fixture: ' + buildId);
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${entry.pobCode.trim()}` });
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.game === ${JSON.stringify(entry.game)} &&
        window.__WEBPOB_STATE__?.().build.level === ${entry.level} && window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading`, entry.game + ' anoint import');
      const before = await settledCalcSnapshot(cdp);
      const original = await storedBuild();
      const version = original.tree.treeVersion;
      const rawTree = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, `apps/web/public/data/${entry.game}-tree-${version}.json`), 'utf8'));
      const tree = { nodes: Object.fromEntries(rawTree.nodes.map(node => [node.id, { ...node,
        kind: node.k === 'n' ? 'notable' : node.k === 'M' ? 'mastery' : 'small', name: { en: node.en }, stats: node.st || [] }])) };
      const recipes = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, `apps/web/public/data/${entry.game}-anoint-recipes.json`), 'utf8'));
      const current = original.items[original.equipped.Amulet]?.implicits.find(line => /^Allocates /.test(line));
      const candidate = Object.values(tree.nodes).find(node => node.kind === 'notable' && recipes[node.id] &&
        !original.tree.allocatedNodeIds.includes(node.id) && `Allocates ${node.name.en}` !== current &&
        node.stats.some(stat => /increased maximum Life/.test(stat))) ||
        Object.values(tree.nodes).find(node => node.kind === 'notable' && recipes[node.id] && !original.tree.allocatedNodeIds.includes(node.id));
      if (!candidate) throw new Error('No unallocated anoint candidate');
      await openTreeToolButton(cdp, viewport, 'tree-open-anoint-btn', 'Open anoint planner');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="anoint-notable-row"]'))`, 'Anoint recipes');
      await input('anoint-search-input', candidate.name.en);
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="anoint-notable-row"]').length === 1`, 'Filtered notable');
      const chips = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="anoint-reagent-chip"]')).map(el => el.textContent)`);
      if (chips.length !== 3 || chips.some(chip => !/[\u4e00-\u9fff]/.test(chip) || /Liquid|Oil|\[.*\|/.test(chip))) issues.push(entry.game + ': invalid localized recipe chips: ' + chips.join(', '));
      await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="anoint-sort-select"]'); el.value = 'ehp'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="anoint-ranking-badge"]'))`, 'Worker EHP ranking', 60_000);
      await inspectFunctionalTab(cdp, entry.game + ' anoint planner ' + viewport.name, issues);
      const overflow = await cdp.evaluate(`(() => { const el = document.querySelector('[data-testid="anoint-selector-modal"]'); return el.scrollWidth > el.clientWidth; })()`);
      if (overflow) issues.push(entry.game + ': anoint dialog overflow');
      await cdpClick(cdp, viewport, visible('anoint-notable-row'), 'Select anoint notable');
      await cdpClick(cdp, viewport, visible('anoint-apply-btn'), 'Apply amulet anoint');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="anoint-selector-modal"]') && window.__WEBPOB_STATE__().calcReady`, 'Anoint recalculation');
      const after = await settledCalcSnapshot(cdp);
      const changed = await storedBuild();
      if (!changed.items[changed.equipped.Amulet]?.implicits.includes(`Allocates ${candidate.name.en}`)) issues.push(entry.game + ': anoint implicit was not persisted');
      if (JSON.stringify(before) === JSON.stringify(after)) issues.push(entry.game + ': anoint did not change live stats');
      const record = { game: entry.game, notable: candidate.name.en, chips, before, after };
      if (entry.game === 'poe1') {
        const initialOverrides = changed.tree.nodeOverrides || {};
        await openTreeToolButton(cdp, viewport, 'open-tattoo-modal-btn', 'Open tattoo editor');
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tattoo-option"]'))`, 'Eligible tattoo node');
        const nodeId = await cdp.evaluate(`Number(document.querySelector('[data-testid="tattoo-node-select"]').value)`);
        if (!changed.tree.allocatedNodeIds.includes(nodeId) || tree.nodes[nodeId]?.kind !== 'small') issues.push('Tattoo target is not an allocated small passive');
        const tattooBefore = await settledCalcSnapshot(cdp);
        await cdpClick(cdp, viewport, visible('tattoo-option'), 'Select tattoo');
        await cdpClick(cdp, viewport, visible('tattoo-apply-btn'), 'Apply tattoo');
        await waitForBrowser(cdp, `document.querySelector('[data-testid="tattoo-active-name"]') && window.__WEBPOB_STATE__().calcReady`, 'Tattoo recalculation');
        const tattooAfter = await settledCalcSnapshot(cdp);
        const tattooBuild = await storedBuild();
        if (!tattooBuild.tree.nodeOverrides?.[nodeId]?.name?.includes('Tattoo')) issues.push('Tattoo override was not persisted');
        if (JSON.stringify(tattooBefore) === JSON.stringify(tattooAfter)) issues.push('Tattoo did not change live stats');
        await inspectFunctionalTab(cdp, 'Tattoo editor ' + viewport.name, issues);
        await cdpClick(cdp, viewport, visible('tattoo-undo-btn'), 'Undo tattoo');
        await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady`, 'Tattoo undo recalculation');
        const undone = await storedBuild();
        if (JSON.stringify(undone.tree.nodeOverrides || {}) !== JSON.stringify(initialOverrides)) issues.push('Undo did not restore node overrides');
        if (JSON.stringify(await settledCalcSnapshot(cdp)) !== JSON.stringify(tattooBefore)) issues.push('Undo did not restore live tattoo stats');
        record.tattoo = { nodeId, before: tattooBefore, after: tattooAfter, undoRestored: true };
        await cdpClick(cdp, viewport, visible('planner-close-btn'), 'Close tattoo editor');
      } else {
        await setTreeToolsOpen(cdp, viewport, true);
        await waitForBrowser(cdp, `Boolean(${visible('tree-open-anoint-btn')})`, 'PoE 2 tools contents mounted');
        if (await cdp.evaluate(`document.querySelectorAll('[data-testid="open-tattoo-modal-btn"]').length`)) issues.push('PoE 2 renders PoE 1 tattoo editor');
        await setTreeToolsOpen(cdp, viewport, false);
        await waitForBrowser(cdp, `!(${visible('tree-open-anoint-btn')})`, 'PoE 2 tools menu closed');
      }
      evidence.push(record);
    }
    return evidence;
  });
}

async function verifyItemsRunesAbyssWorkbench(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {

    const evidence = {};
    if (gameFilter !== 'poe1') {
      // Part 1: PoE 2 Runes & Soul Cores Socket Editor
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await navigateToSample(cdp, 'zh-CN', gameFilter);
      if (gameFilter === 'all') {
        await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'initial sample build');
        await setMobileMenu(cdp, viewport, true);
        await cdpClick(
          cdp,
          viewport,
          `Array.from(document.querySelectorAll('header button')).find(b => b.textContent.trim() === 'PoE 2' && b.getClientRects().length)`,
          'Switch to PoE 2',
        );
        await setMobileMenu(cdp, viewport, false);
      }
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`,
        'PoE 2 sample build ready',
      );
      await cdpClick(cdp, viewport, navButton('装备'), 'PoE 2 Items tab');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-rune-editor"]'))`, 'PoE 2 Rune Editor visible');
      const beforeRune = await settledCalcSnapshot(cdp);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-rune-add-btn"]')`, 'Open PoE 2 Rune Picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-rune-picker"]'))`, 'PoE 2 Rune Picker open');
      await fillControl(cdp, `document.querySelector('[data-testid="poe2-rune-search"]')`, '钢铁');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-rune-option-Greater Iron Rune"]'))`, 'Greater Iron Rune option');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-rune-option-Greater Iron Rune"]')`, 'Socket Greater Iron Rune');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-rune-slot-0"]'))`, 'Socketed rune rendered');
      const afterRune = await settledCalcSnapshot(cdp);
      if (!(afterRune.totalDps > beforeRune.totalDps)) {
        throw new Error(`PoE 2 Greater Iron Rune on Wand did not increase DPS (${beforeRune.totalDps} -> ${afterRune.totalDps})`);
      }
      await inspectFunctionalTab(cdp, `PoE 2 Rune Editor ${viewport.name}`, issues);
      evidence.poe2RuneDps = { before: beforeRune.totalDps, after: afterRune.totalDps };
    }

    if (gameFilter !== 'poe2') {
      // Part 2: PoE 1 Abyssal Sub-Sockets + Upgraded Prefix/Suffix Rare Crafting Workbench
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe1' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`,
        'PoE 1 sample build ready',
      );
      await cdpClick(cdp, viewport, navButton('装备'), 'PoE 1 Items tab');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="item-sub-sockets"]') && document.querySelector('[data-testid="sub-socket-row-Belt Abyssal Socket 1"]'))`,
        'Stygian Vise Abyssal Sub-Socket visible',
      );
      const beforeAbyss = await settledCalcSnapshot(cdp);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="sub-socket-row-Belt Abyssal Socket 1"]')`, 'Select Belt Abyssal Socket 1');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="sub-socket-preset-abyss_spell_lightning"]'))`, 'Abyssal preset jewel button');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="sub-socket-preset-abyss_spell_lightning"]')`, 'Equip Abyssal Jewel preset');
      await waitForBrowser(
        cdp,
        `(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build; return Boolean(b.equipped['Belt Abyssal Socket 1']); })()`,
        'Abyssal Jewel equipped in sub-socket',
      );
      const afterAbyss = await settledCalcSnapshot(cdp);
      if (!(afterAbyss.life > beforeAbyss.life && afterAbyss.totalDps > beforeAbyss.totalDps)) {
        throw new Error(`Abyssal Jewel did not increase Life & DPS (Life ${beforeAbyss.life} -> ${afterAbyss.life}, DPS ${beforeAbyss.totalDps} -> ${afterAbyss.totalDps})`);
      }

      // Rare Crafting Workbench is open by default on craftable slots (Belt)
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-prefix-list"]') && document.querySelector('[data-testid="workbench-suffix-list"]'))`,
        'Workbench Prefix/Suffix lists visible by default',
      );
      // Add 1 extra Prefix + 1 extra Suffix via the structured searchable affix submenu
      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('[data-testid="workbench-prefix-list"] button[data-testid^="workbench-slot-picker-prefix-"]')).find(b => b.querySelector('svg.lucide-plus'))`,
        'Open empty Prefix submenu in Workbench',
      );
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] button'))`,
        'Prefix affix submenu open',
      );
      await cdpClick(
        cdp,
        viewport,
        `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`,
        'Pick Prefix from submenu',
      );
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-affix-submenu"]')`,
        'Prefix submenu closed after selection',
      );
      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('[data-testid="workbench-suffix-list"] button[data-testid^="workbench-slot-picker-suffix-"]')).find(b => b.querySelector('svg.lucide-plus'))`,
        'Open empty Suffix submenu in Workbench',
      );
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] button'))`,
        'Suffix affix submenu open',
      );
      await cdpClick(
        cdp,
        viewport,
        `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`,
        'Pick Suffix from submenu',
      );
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-affix-submenu"]')`,
        'Suffix submenu closed after selection',
      );
      // Drag/adjust first Prefix roll slider to 100
      const sliderVal = await cdp.evaluate(`(() => {
      const slider = document.querySelector('[data-testid="workbench-prefix-list"] input[type="range"]');
      if (!slider) throw new Error('Missing workbench roll slider');
      slider.scrollIntoView({ block: 'center' });
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(slider, '100');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      return slider.value;
    })()`);
      if (sliderVal !== '100') throw new Error(`Expected workbench roll slider to be 100, got ${sliderVal}`);
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-prefix-list"]').innerText.includes('100%')`,
        'Roll slider live preview 100%',
      );

      const beforeCraft = await settledCalcSnapshot(cdp);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-equip-btn"]')`, 'Equip Crafted Rare Item');
      await waitForBrowser(
        cdp,
        `(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build; const belt = b.items[b.equipped['Belt']]; return Boolean(belt && belt.name.startsWith('Crafted ')); })()`,
        'Crafted rare item equipped',
      );
      const afterCraft = await settledCalcSnapshot(cdp);
      if (
        afterCraft.life === beforeCraft.life &&
        afterCraft.totalDps === beforeCraft.totalDps &&
        afterCraft.effectiveHitPool === beforeCraft.effectiveHitPool
      ) {
        throw new Error(`Equipping crafted rare item did not change live stats (${JSON.stringify({ beforeCraft, afterCraft })})`);
      }
      await inspectFunctionalTab(cdp, `PoE 1 Abyss & Workbench ${viewport.name}`, issues);
      evidence.poe1Abyss = { beforeLife: beforeAbyss.life, afterLife: afterAbyss.life, beforeDps: beforeAbyss.totalDps, afterDps: afterAbyss.totalDps };
      evidence.poe1Craft = { beforeLife: beforeCraft.life, afterLife: afterCraft.life, beforeEhp: beforeCraft.effectiveHitPool, afterEhp: afterCraft.effectiveHitPool };
    }

    return evidence;
  });
}

async function verifyItemsGroupingAndStructuredWorkbench(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {

    const evidence = {};
    if (gameFilter !== 'poe1') {
      // 1. PoE 2 zh-TW: Equipment Slot Grouping + Side-by-Side Split + Structured Affix Pools + Tier Picker + Corrupted Implicit
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await navigateToSample(cdp, 'zh-TW', gameFilter);
      if (gameFilter === 'all') {
        await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'initial zh-TW build');
        await setMobileMenu(cdp, viewport, true);
        await cdpClick(
          cdp,
          viewport,
          `Array.from(document.querySelectorAll('header button')).find(b => b.textContent.trim() === 'PoE 2' && b.getClientRects().length)`,
          'Switch to PoE 2 (zh-TW)',
        );
        await setMobileMenu(cdp, viewport, false);
      }
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`,
        'PoE 2 zh-TW sample build ready',
      );
      await cdpClick(cdp, viewport, navButton('裝備'), 'PoE 2 zh-TW Items tab');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="slot-group-weapons"]') && document.querySelector('[data-testid="slot-group-charms"]') && Number(document.querySelector('[data-testid="workbench-base-picker"]')?.dataset.baseCount) > 0)`,
        'PoE 2 grouped slots and structured workbench loaded',
      );

      // Searchable Base & Subtype Picker on Weapon 1: open submenu, verify subtype filter pills, search inside options, select a Wand
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-picker"]')`, 'Open Weapon 1 base picker');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-base-submenu"]') && document.querySelector('[data-testid="workbench-base-subtype-wand"]') && document.querySelectorAll('[data-testid="workbench-base-option"]').length > 50)`,
        'Weapon 1 searchable base submenu and subtype pills visible',
      );
      const openBaseOverflow = await cdp.evaluate(`({
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: document.querySelector('main') ? document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth : 0,
    })`);
      if (openBaseOverflow.doc > 1 || openBaseOverflow.main > 1) {
        issues.push(`PoE 2 Weapon 1 open base submenu ${viewport.name}: horizontal overflow (${JSON.stringify(openBaseOverflow)})`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-subtype-wand"]')`, 'Filter Weapon 1 to Wand subtype');
      await waitForBrowser(
        cdp,
        `(() => {
        const pill = document.querySelector('[data-testid="workbench-base-subtype-wand"]');
        const opts = Array.from(document.querySelectorAll('[data-testid="workbench-base-option"]'));
        return pill?.getAttribute('aria-pressed') === 'true' && opts.length > 0 && opts.length < 40 && opts.some(o => o.dataset.baseName === 'Dueling Wand') && !opts.some(o => /Bow|Sword|Mace|Axe|Spear|Crossbow/i.test(o.dataset.baseName || ''));
      })()`,
        'Weapon 1 filtered to Wand bases only',
      );
      await fillControl(cdp, `document.querySelector('[data-testid="workbench-base-search"]')`, 'Dueling');
      await waitForBrowser(
        cdp,
        `(() => {
        const opts = Array.from(document.querySelectorAll('[data-testid="workbench-base-option"]'));
        return opts.length >= 1 && opts.some(o => o.dataset.baseName === 'Dueling Wand');
      })()`,
        'In-dropdown base search matched Dueling Wand',
      );
      const wandOptionText = await cdp.evaluate(`document.querySelector('[data-testid="workbench-base-option"][data-base-name="Dueling Wand"]')?.innerText || ''`);
      if (!/[\u4e00-\u9fff]/.test(wandOptionText) || /\[[^|\]]+\|[^\]]+\]/.test(wandOptionText)) {
        throw new Error(`Weapon 1 zh-TW base option localization check failed: ${wandOptionText}`);
      }
      // IME composition Enter (keyCode 229) must NOT submit or close the base search submenu
      await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-testid="workbench-base-search"]');
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { value: 229 });
      input.dispatchEvent(ev);
    })()`);
      await sleep(100);
      if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="workbench-base-submenu"]'))`))) {
        throw new Error('IME composition Enter unexpectedly closed base picker submenu');
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-option"][data-base-name="Dueling Wand"]')`, 'Select Dueling Wand from searchable base menu');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-base-submenu"]') && document.querySelector('[data-testid="workbench-base-picker"]')?.dataset.baseName === 'Dueling Wand'`,
        'Base picker updated to Dueling Wand and submenu closed',
      );
      // Reselecting the already-selected base must preserve expanded P4 slots without resetting draft
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-add-prefix-slot"]')`, 'Expand Dueling Wand to 4 prefix slots');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid^="workbench-prefix-slot-"]').length === 4`, 'Dueling Wand P4 expanded');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-picker"]')`, 'Reopen base picker on Dueling Wand');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-base-option"][data-base-name="Dueling Wand"]'))`, 'Dueling Wand option visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-option"][data-base-name="Dueling Wand"]')`, 'Reselect current Dueling Wand');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-base-submenu"]') && document.querySelectorAll('[data-testid^="workbench-prefix-slot-"]').length === 4`,
        'Reselecting current base preserved 4-prefix draft',
      );

      // Verify all 5 PoE 2 slot groups + Jewels section render, and collapse/expand works
      const poe2Groups = await cdp.evaluate(`({
      weapons: Boolean(document.querySelector('[data-testid="slot-group-weapons"]')),
      armour: Boolean(document.querySelector('[data-testid="slot-group-armour"]')),
      accessories: Boolean(document.querySelector('[data-testid="slot-group-accessories"]')),
      flasks: Boolean(document.querySelector('[data-testid="slot-group-flasks"]')),
      charms: Boolean(document.querySelector('[data-testid="slot-group-charms"]')),
      jewels: Boolean(document.querySelector('[data-testid="items-jewel-sockets-section"]')),
    })`);
      for (const [k, ok] of Object.entries(poe2Groups)) {
        if (!ok) throw new Error(`Missing PoE 2 slot group section: ${k}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="slot-group-toggle-flasks"]')`, 'Collapse flasks group');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="equipment-slot-Flask 1"]')`, 'Flask 1 hidden when group collapsed');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="slot-group-toggle-flasks"]')`, 'Re-expand flasks group');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="equipment-slot-Flask 1"]'))`, 'Flask 1 visible when group re-expanded');

      // Charm 1 now opens Magic-only Charm Crafting Workbench (no Rare toggle, all 13 Charm bases)
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Charm 1"]')`, 'Select Charm 1');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="rare-workbench"]') && !document.querySelector('[data-testid="workbench-rarity-toggle"]') && Number(document.querySelector('[data-testid="workbench-base-picker"]')?.getAttribute('data-base-count') || 0) >= 13)`,
        'Magic-only Charm Workbench open for Charm slot',
      );

      // Select Body Armour -> test 1-click Load Equipped Item into workbench
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Body Armour"]')`, 'Select Body Armour');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-load-equipped-btn"]'))`, 'Load Equipped button visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-load-equipped-btn"]')`, 'Load Equipped Body Armour');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="rare-workbench"] [role="status"]'))`,
        'Load equipped feedback displayed',
      );

      // On Desktop, verify side-by-side split & zero overflow at BOTH 1440x860 AND 1280x800
      if (viewport.name === 'desktop') {
        const checkSideBySide = async (label) => {
          const geo = await cdp.evaluate(`(() => {
          const split = document.querySelector('[data-testid="items-workspace-split"]');
          const bench = document.querySelector('[data-testid="rare-workbench"]');
          const card = split?.firstElementChild;
          const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          const main = document.querySelector('main');
          const mainOverflow = main ? main.scrollWidth - main.clientWidth : 0;
          return {
            sideBySide: Boolean(card && bench && bench.getBoundingClientRect().left > card.getBoundingClientRect().left + 80),
            docOverflow,
            mainOverflow,
            benchWidth: bench ? Math.round(bench.getBoundingClientRect().width) : 0,
          };
        })()`);
          if (!geo.sideBySide) throw new Error(`${label}: workbench is not side-by-side with item card (${JSON.stringify(geo)})`);
          if (geo.docOverflow > 1 || geo.mainOverflow > 1) {
            issues.push(`${label}: horizontal overflow detected (${JSON.stringify(geo)})`);
          }
        };
        await checkSideBySide('Desktop 1440x860');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await new Promise((r) => setTimeout(r, 150));
        await checkSideBySide('Laptop 1280x800');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
        await new Promise((r) => setTimeout(r, 150));
      }

      // Select Ring 1 -> verify slot-level base filtering (only Ring bases in zh-TW) + in-dropdown base search + Abyss + Breach + Base T-tier + Corrupted Implicit
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Ring 1"]')`, 'Select Ring 1');
      await waitForBrowser(
        cdp,
        `(() => {
        // Body Armour also has an Abyss pool. The slot-change effect resets the loaded draft and closes the picker.
        const bench = document.querySelector('[data-testid="rare-workbench"]');
        const picker = bench?.querySelector('[data-testid="workbench-base-picker"]');
        if (!picker || !(Number(picker.dataset.baseCount) >= 3) || !/Ring|Signet|Hoop/i.test(picker.dataset.baseName) ||
            picker.getAttribute('aria-expanded') !== 'false' || bench.querySelector('[role="status"]')) return false;
        const pool = bench.querySelector('[data-testid="workbench-slot-pool-prefix-0"]');
        return Boolean(pool && Array.from(pool.options).some(o => o.value === 'abyss' && !o.textContent.includes('(0)')));
      })()`,
        'Ring 1 official bases and Abyss/Breach pools ready',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-picker"]')`, 'Open Ring 1 searchable base menu');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-base-picker"]')?.getAttribute('aria-expanded') === 'true' &&
        document.querySelectorAll('[data-testid="workbench-base-option"]').length >= 3`,
        'Ring 1 base options visible in submenu',
      );
      const ringBaseCheck = await cdp.evaluate(`(() => {
      const opts = Array.from(document.querySelectorAll('[data-testid="workbench-base-option"]')).map(o => ({ v: o.dataset.baseName || '', t: o.innerText || '' }));
      return {
        count: opts.length,
        hasSubtypesBar: Boolean(document.querySelector('[data-testid="workbench-base-subtypes"]')),
        allRingLike: opts.every(o => /Ring|Signet|Hoop/i.test(o.v)),
        hasLocalizedCjk: opts.some(o => /[\\u4e00-\\u9fff]/.test(o.t)),
      };
    })()`);
      if (ringBaseCheck.hasSubtypesBar || !ringBaseCheck.allRingLike || !ringBaseCheck.hasLocalizedCjk) {
        throw new Error(`Ring 1 base filter check failed: ${JSON.stringify(ringBaseCheck)}`);
      }
      await fillControl(cdp, `document.querySelector('[data-testid="workbench-base-search"]')`, '裂痕');
      await waitForBrowser(
        cdp,
        `(() => {
        const opts = Array.from(document.querySelectorAll('[data-testid="workbench-base-option"]'));
        return opts.length >= 1 && opts.every(o => /Breach Ring/i.test(o.dataset.baseName || '') || /裂痕|裂隙/.test(o.innerText || ''));
      })()`,
        'Ring 1 in-dropdown CJK search narrowed to Breach Ring',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-option"]')`, 'Select searched Breach Ring');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-base-submenu"]') && /Breach Ring/i.test(document.querySelector('[data-testid="workbench-base-picker"]')?.dataset.baseName || '')`,
        'Breach Ring selected from searchable base picker',
      );

      const selectPool = async (testId, poolVal) => {
        await cdp.evaluate(`(() => {
        const sel = document.querySelector('[data-testid="${testId}"]');
        if (!sel) throw new Error('Missing pool select ${testId}');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, ${JSON.stringify(poolVal)});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      };

      // P1: Abyss (Desecrated) pool -> open submenu -> verify zh-TW localized & zero markup -> pick first
      await selectPool('workbench-slot-pool-prefix-0', 'abyss');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-slot-picker-prefix-0"]')`, 'Open P1 Abyss submenu');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button').length > 0`, 'Abyss submenu entries');
      const abyssText = await cdp.evaluate(`document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto').innerText`);
      if (!/[\u4e00-\u9fff]/.test(abyssText) || /\[[^|\]]+\|[^\]]+\]/.test(abyssText)) {
        throw new Error(`PoE 2 Abyss zh-TW localization check failed: ${abyssText.slice(0, 200)}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick P1 Abyss mod');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]')`, 'P1 submenu closed');

      // P2: Breach pool -> open submenu -> verify zh-TW localized & zero markup -> pick first
      await selectPool('workbench-slot-pool-prefix-1', 'breach');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-slot-picker-prefix-1"]')`, 'Open P2 Breach submenu');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button').length > 0`, 'Breach submenu entries');
      const breachText = await cdp.evaluate(`document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto').innerText`);
      if (!/[\u4e00-\u9fff]/.test(breachText) || /\[[^|\]]+\|[^\]]+\]/.test(breachText)) {
        throw new Error(`PoE 2 Breach zh-TW localization check failed: ${breachText.slice(0, 200)}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick P2 Breach mod');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]')`, 'P2 submenu closed');

      // P3 + dynamic P4 slot expansion (PoE 2 extra prefix support): add P4, fill P3 & P4, verify 4 prefixes craft cleanly
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-add-prefix-slot"]')`, 'Expand Prefix slots to P4');
      await waitForBrowser(
        cdp,
        `document.querySelectorAll('[data-testid^="workbench-prefix-slot-"]').length === 4 && Boolean(document.querySelector('[data-testid="workbench-remove-prefix-slot"]'))`,
        'P4 prefix slot expanded with shrink button',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-slot-picker-prefix-2"]')`, 'Open P3 submenu');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button').length > 0`, 'P3 submenu entries');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick P3 mod');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]')`, 'P3 submenu closed');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-slot-picker-prefix-3"]')`, 'Open P4 submenu');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button').length > 0`, 'P4 submenu entries');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick P4 mod');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]')`, 'P4 submenu closed');

      // S1: Switch right-side T-tier dropdown to a lower tier and verify live text updates
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-slot-tier-suffix-0"]')?.options.length >= 2`,
        'S1 right-side T-tier selector visible with multiple tiers',
      );
      const tierChange = await cdp.evaluate(`(() => {
      const pickerBtn = document.querySelector('[data-testid="workbench-slot-picker-suffix-0"]');
      const beforeText = pickerBtn ? pickerBtn.innerText.trim() : '';
      const sel = document.querySelector('[data-testid="workbench-slot-tier-suffix-0"]');
      const nextVal = sel.options[Math.min(3, sel.options.length - 1)].value;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, nextVal);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { beforeText, nextVal, tierCount: sel.options.length };
    })()`);
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-slot-picker-suffix-0"]')?.innerText.trim() !== ${JSON.stringify(tierChange.beforeText)}`,
        'S1 affix text updated after switching T-tier',
      );

      // Corrupted Implicit slot -> pick a localized zh-TW corrupted implicit
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-corrupted-picker"]')`, 'Open Corrupted Implicit submenu');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button').length > 0`, 'Corrupted Implicit entries');
      const corrText = await cdp.evaluate(`document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto').innerText`);
      if (!/[\u4e00-\u9fff]/.test(corrText) || /\[[^|\]]+\|[^\]]+\]/.test(corrText)) {
        throw new Error(`PoE 2 Corrupted zh-TW localization check failed: ${corrText.slice(0, 200)}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick Corrupted Implicit');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-corrupted-clear"]'))`, 'Corrupted Implicit selected');

      // The finished delta wraps the equip button onto a new line on mobile. Wait before measuring its click point.
      await waitForBrowser(cdp, `(() => {
      const delta = document.querySelector('[data-testid="rare-workbench"] [aria-live="polite"]')?.textContent;
      return delta?.includes('ΔDPS') && (delta.includes('ΔEHP') || delta.includes('Δ有效血池'));
    })()`, 'Corrupted Breach Ring worker preview');
      const ringDraft = await cdp.evaluate(`(() => {
      const filled = kind => document.querySelectorAll('[data-testid^="workbench-toggle-crafted-' + kind + '-"]').length;
      document.addEventListener('click', event => {
        window.__ringClickTarget = event.target.closest('[data-testid]')?.dataset.testid || event.target.tagName;
      }, { capture: true, once: true });
      return { prefixes: filled('prefix'), suffixes: filled('suffix'),
        corrupted: Boolean(document.querySelector('[data-testid="workbench-corrupted-clear"]')) };
    })()`);
      if (ringDraft.prefixes !== 4 || ringDraft.suffixes < 2 || !ringDraft.corrupted) {
        throw new Error(`Incomplete Breach Ring draft: ${JSON.stringify(ringDraft)}`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-equip-btn"]')`, 'Equip crafted PoE 2 Ring');
      const ringClickTarget = await cdp.evaluate('window.__ringClickTarget');
      if (ringClickTarget !== 'workbench-equip-btn') throw new Error(`Ring equip click hit ${ringClickTarget || 'no target'}`);
      const savedRing = await waitForBrowser(
        cdp,
        `(() => {
        const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
        const r = b.items[b.equipped['Ring 1']];
        return r && r.name.startsWith('Crafted ') && r.corrupted === true && r.implicits.length > 0 && r.explicits.length >= 6 &&
          { corrupted: r.corrupted, implicits: r.implicits.length, explicits: r.explicits.length };
      })()`,
        'Crafted corrupted Ring with 4+ prefixes equipped',
      );
      await inspectFunctionalTab(cdp, `PoE 2 zh-TW Grouped Items & Workbench ${viewport.name}`, issues);
      Object.assign(evidence, {
        poe2RingBases: ringBaseCheck.count,
        poe2TierCount: tierChange.tierCount,
        ringDraft, ringClickTarget, savedRing,
      });
    }

    if (gameFilter !== 'poe2') {
      // 2. PoE 1 zh-CN: verify PoE 1 slot groups (no charms) + crafted & influence pools available
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe1' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`,
        'PoE 1 zh-CN sample build ready',
      );
      await cdpClick(cdp, viewport, navButton('装备'), 'PoE 1 zh-CN Items tab');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="slot-group-weapons"]') && document.querySelector('[data-testid="slot-group-flasks"]') && !document.querySelector('[data-testid="slot-group-charms"]'))`,
        'PoE 1 slot groups rendered cleanly',
      );
      // PoE 1 sample Weapon 1 equips Unique Void Battery -> Unique Workbench opens first; switch to Rare Replacement
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="poe1-unique-workbench"]'))`,
        'PoE 1 Unique Workbench visible for Void Battery',
      );
      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '新建稀有替换')`,
        'Switch PoE 1 Weapon 1 to New rare replacement workbench',
      );
      await waitForBrowser(
        cdp,
        `(() => {
        const pool = document.querySelector('[data-testid="workbench-slot-pool-prefix-0"]');
        if (!pool) return false;
        const vals = Array.from(pool.options).map(o => o.value);
        return vals.includes('crafted') && vals.includes('influence') && vals.includes('veiled') && vals.includes('delve') && vals.includes('incursion') && !vals.includes('abyss');
      })()`,
        'PoE 1 crafted, influence, veiled, delve, and incursion pools present',
      );
      // Verify PoE 1 zh-CN searchable base picker shows weapon subtype pills and closes cleanly on Escape
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-base-picker"]')`, 'Open PoE 1 Weapon 1 base picker');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-base-submenu"]') && document.querySelector('[data-testid="workbench-base-subtype-wand"]') && document.querySelector('[data-testid="workbench-base-subtype-bow"]'))`,
        'PoE 1 Weapon 1 subtype pills rendered in zh-CN',
      );
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-base-submenu"]')`,
        'PoE 1 base submenu closed via Escape key',
      );
      await inspectFunctionalTab(cdp, `PoE 1 zh-CN Grouped Items & Workbench ${viewport.name}`, issues);
    }

    return evidence;
  });
}

async function verifyConfigFilterAndEndgameJewels(port, viewport, builds, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Browser.grantPermissions', { origin: BASE_URL, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    const configNav = { en: 'Configuration', 'zh-CN': '配置', 'zh-TW': '設定' };
    const itemsNav = { en: 'Items', 'zh-CN': '装备', 'zh-TW': '裝備' };
    const treeNav = { en: 'Tree', 'zh-CN': '天赋树', 'zh-TW': '天賦樹' };
    const configRuns = [
      ['poe2', 'poe2-stormweaver-spark', 'zh-TW', '感電'],
      ['poe2', 'poe2-stormweaver-spark', 'en', 'Lightning'],
      ['poe1', 'poe1-slayer-elemental-hit', 'zh-CN', '暴击球'],
    ];
    const configEvidence = [];

    for (const [game, buildId, locale, searchQuery] of configRuns.filter(([game]) => gameFilter === 'all' || game === gameFilter)) {
      const entry = builds.find(b => b.id === buildId);
      if (!entry) throw new Error(`Missing fixture ${buildId}`);
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${entry.pobCode.trim()}` });
      await waitForBrowser(cdp, `(() => {
        const s = window.__WEBPOB_STATE__?.();
        return document.documentElement?.lang === ${JSON.stringify(locale)} && s && !s.dataLoading && s.calcReady === true &&
          s.build.game === ${JSON.stringify(game)} && !s.build.id.startsWith('sample-');
      })()`, `${buildId} ${locale} import`);
      await settledCalcSnapshot(cdp);

      if (game === 'poe2') {
        await cdpClick(cdp, viewport, navButton(itemsNav[locale]), `${locale} PoE 2 Items tab`);
        await waitForBrowser(cdp, `Boolean(document.querySelector('main textarea'))`, `${locale} PoE 2 Items ready`);
        if (await cdp.evaluate(`document.querySelectorAll('[data-testid="open-endgame-jewel-builder-btn"]').length`)) {
          issues.push(`PoE 2 ${locale}: unexpectedly rendered PoE 1 Endgame Jewel Builder button`);
        }
      }

      await cdpClick(cdp, viewport, navButton(configNav[locale]), `${locale} Config tab`);
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-filter-toolbar"]'))`, `${locale} Config filter toolbar`);
      const initialCounts = await cdp.evaluate(`(() => {
        const badge = document.querySelector('[data-testid="config-relevant-count"]');
        const relBtn = document.querySelector('[data-testid="config-relevant-toggle"]');
        return {
          pressed: relBtn?.getAttribute('aria-pressed'),
          visible: Number(badge?.dataset.visibleCount),
          relevant: Number(badge?.dataset.relevantCount),
          total: Number(badge?.dataset.totalCount),
        };
      })()`);
      if (initialCounts.pressed !== 'true' || !(initialCounts.relevant > 0 && initialCounts.relevant < initialCounts.total) || initialCounts.visible !== initialCounts.relevant) {
        issues.push(`${game} ${locale}: invalid initial Relevant-Only counts ${JSON.stringify(initialCounts)}`);
      }
      await inspectFunctionalTab(cdp, `${game} ${locale} Config Relevant-Only ${viewport.name}`, issues);

      // Toggle to Show All and verify all controls become visible without horizontal overflow
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-show-all-toggle"]')`, `${locale} Show All toggle`);
      await waitForBrowser(cdp, `document.querySelector('[data-testid="config-show-all-toggle"]')?.getAttribute('aria-pressed') === 'true' &&
        Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.visibleCount) === ${initialCounts.total}`, `${locale} Show All visible count`);
      await inspectFunctionalTab(cdp, `${game} ${locale} Config Show-All ${viewport.name}`, issues);

      // On PoE 1 zh-CN, verify non-default user override stays visible when switching back to Relevant-Only
      if (game === 'poe1' && locale === 'zh-CN') {
        const lowLifeCheckbox = `Array.from(document.querySelectorAll('main label')).find(el => el.textContent.includes('处于低血状态'))?.querySelector('input[type="checkbox"]')`;
        await cdpClick(cdp, viewport, lowLifeCheckbox, 'Customize Low Life toggle');
        await waitForBrowser(cdp, `(${lowLifeCheckbox})?.checked === true`, 'Low Life checked');
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-relevant-toggle"]')`, 'Switch back to Relevant Only with override');
        await waitForBrowser(cdp, `Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.relevantCount) === ${initialCounts.relevant + 1}`, 'Customized control kept relevant');
        if (!await cdp.evaluate(`Boolean(${lowLifeCheckbox})`)) {
          issues.push('Customized Low Life toggle disappeared under Relevant-Only');
        }
        // Uncheck to restore baseline build state
        await cdpClick(cdp, viewport, lowLifeCheckbox, 'Restore Low Life toggle');
        await waitForBrowser(cdp, `Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.relevantCount) === ${initialCounts.relevant}`, 'Relevant count restored after unchecking override');
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-relevant-toggle"]')`, `${locale} Relevant Only toggle`);
        await waitForBrowser(cdp, `Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.visibleCount) === ${initialCounts.relevant}`, `${locale} Relevant Only restored`);
      }

      // Exercise instant trilingual search + clear button
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-search-input"]')`, `${locale} Config search input`);
      await cdp.send('Input.insertText', { text: searchQuery });
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-search-clear"]'))`, `${locale} Config search clear button`);
      const searchVisible = await cdp.evaluate(`Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.visibleCount)`);
      if (!(searchVisible > 0 && searchVisible < initialCounts.relevant)) {
        issues.push(`${game} ${locale}: expected search "${searchQuery}" to narrow relevant controls (0 < ${searchVisible} < ${initialCounts.relevant})`);
      }
      await inspectFunctionalTab(cdp, `${game} ${locale} Config Search ${viewport.name}`, issues);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-search-clear"]')`, `${locale} Clear config search`);
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="config-search-clear"]') &&
        Number(document.querySelector('[data-testid="config-relevant-count"]')?.dataset.visibleCount) === ${initialCounts.relevant}`, `${locale} Config search cleared`);
      configEvidence.push({ game, locale, ...initialCounts, searchQuery, searchVisible });
    }

    if (gameFilter === 'poe2') return { configEvidence };

    // Part 2: PoE 1 Watcher's Eye & Forbidden Flesh/Flame Builder (currently loaded: poe1-slayer-elemental-hit in zh-CN)
    // 2A. Open from PassiveTreeCanvas PoE 1 jewel socket modal (#54127)
    await cdpClick(cdp, viewport, navButton(treeNav['zh-CN']), 'CN Tree tab for jewel modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('main canvas'))`, 'PoE 1 tree canvas');
    await fillControl(cdp, visible('main input[type="text"]'), '#54127');
    await waitForBrowser(cdp, `Boolean(${visible('main button[data-testid="tree-search-next-btn"]')})`, 'Socket #54127 search match');
    await cdpClick(cdp, viewport, visible('main button[data-testid="tree-search-next-btn"]'), 'Jump to socket #54127');
    await sleep(650);
    await cdp.evaluate(`document.activeElement?.blur()`);
    await cdpClick(cdp, viewport, `document.querySelector('main canvas')`, 'Click allocated socket #54127 on canvas');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="jewel-modal-open-endgame-builder-btn"]'))`, 'PoE 1 jewel socket modal builder trigger');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-modal-open-endgame-builder-btn"]')`, 'Open Endgame Jewel Builder from socket modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="endgame-jewel-builder-modal"]')) &&
      Number(document.querySelector('[data-testid="watchers-socket-select"]')?.value) === 54127`, 'Endgame Jewel Builder preselected socket #54127');
    if (await cdp.evaluate(`(() => { const m = document.querySelector('[data-testid="endgame-jewel-builder-modal"]'); return m.scrollWidth > m.clientWidth; })()`)) {
      issues.push('Endgame Jewel Builder modal overflow when opened from Tree socket');
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="endgame-jewel-close-btn"]')`, 'Close builder opened from Tree');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="endgame-jewel-builder-modal"]')`, 'Builder closed');

    // 2B. Open from ItemsTab and exercise Watcher's Eye + Forbidden Flesh/Flame live preview, Trade URLs, and 1-click equip
    await cdpClick(cdp, viewport, navButton(itemsNav['zh-CN']), 'CN Items tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="open-endgame-jewel-builder-btn"]'))`, 'ItemsTab Endgame Jewel Builder button');
    const beforeCalc = await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="open-endgame-jewel-builder-btn"]')`, 'Open Endgame Jewel Builder from ItemsTab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="endgame-jewel-builder-modal"]'))`, 'Endgame Jewel Builder dialog');

    // Watcher's Eye: Match My Active Auras defaults ON -> 6 mods (Precision + Grace) -> toggle OFF -> 51 mods -> back ON -> 6 mods
    await waitForBrowser(cdp, `document.querySelector('[data-testid="watchers-match-active-toggle"]')?.getAttribute('aria-pressed') === 'true' &&
      document.querySelectorAll('[data-testid="watchers-mod-option"]').length === 6`, 'Active Precision + Grace aura filter');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="watchers-match-active-toggle"]')`, 'Show all 17 Watcher auras');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="watchers-mod-option"]').length >= 51`, 'All 51 Watcher mods');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="watchers-match-active-toggle"]')`, 'Re-enable Match Active Auras');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="watchers-mod-option"]').length === 6`, 'Filtered Precision + Grace Watcher mods');
    // Pick a 3rd mod (Grace spell suppression, index 3) so both DPS and EHP increase simultaneously
    await cdpClick(cdp, viewport, `document.querySelectorAll('[data-testid="watchers-mod-option"]')[3]`, 'Pick 3rd Grace Watcher mod');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="watchers-mod-option"][aria-pressed="true"]').length === 3 &&
      document.querySelector('[data-testid="watchers-worker-preview"]')?.dataset.ready === 'true'`, '3-mod Watcher Worker preview', 60_000);
    const wePreviewText = await cdp.evaluate(`document.querySelector('[data-testid="watchers-worker-preview"]')?.textContent || ''`);
    if (!/DPS \+\d+\.\d+% · EHP \+\d+\.\d+%/.test(wePreviewText)) {
      issues.push(`Expected positive DPS & EHP Watcher preview for Precision + Grace, got "${wePreviewText}"`);
    }
    await inspectFunctionalTab(cdp, `Watcher builder CN ${viewport.name}`, issues);
    if (await cdp.evaluate(`(() => { const m = document.querySelector('[data-testid="endgame-jewel-builder-modal"]'); return m.scrollWidth > m.clientWidth; })()`)) {
      issues.push('Watcher builder modal horizontal overflow');
    }

    // Real clipboard Copy Trade URL check (no hardcoded /Standard, Tencent CN names)
    const weTradeUrl = await withClipboardLock(cdp, async () => {
      await cdp.evaluate(`navigator.clipboard.writeText('watchers-trade-sentinel')`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="watchers-copy-trade-btn"]')`, 'Copy Watcher Trade URL');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="endgame-jewel-notice"]'))`, 'Watcher Trade copy notice');
      return await cdp.evaluate(`navigator.clipboard.readText()`);
    });
    if (!weTradeUrl.startsWith('https://poe.game.qq.com/trade/search?q=') || weTradeUrl.includes('/Standard')) {
      issues.push(`Invalid Watcher Trade URL: ${weTradeUrl}`);
    } else {
      const wePayload = JSON.parse(decodeURIComponent(new URL(weTradeUrl).searchParams.get('q') || '{}'));
      if (wePayload?.query?.name !== '守望之眼' || wePayload?.query?.type !== '三相珠宝' || wePayload?.query?.stats?.[0]?.filters?.length !== 3) {
        issues.push(`Invalid Watcher Trade JSON payload: ${JSON.stringify(wePayload)}`);
      }
    }

    // Socket Watcher's Eye into #54127 and verify live DPS + EHP increase
    const weTargetSocket = await cdp.evaluate(`Number(document.querySelector('[data-testid="watchers-socket-select"]')?.value)`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="watchers-equip-btn"]')`, 'Socket Watcher Eye');
    await waitForBrowser(cdp, `(() => {
      const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
      const id = b.tree.socketedJewels?.[${weTargetSocket}];
      return Boolean(id && b.items[id]?.name === "Watcher's Eye");
    })()`, 'Socketed Watcher Eye in storage');
    const afterWeCalc = await settledCalcSnapshot(cdp);
    if (!(afterWeCalc.totalDps > beforeCalc.totalDps && afterWeCalc.effectiveHitPool > beforeCalc.effectiveHitPool)) {
      issues.push(`Expected Watcher's Eye to increase live DPS & EHP (DPS ${beforeCalc.totalDps} -> ${afterWeCalc.totalDps}, EHP ${beforeCalc.effectiveHitPool} -> ${afterWeCalc.effectiveHitPool})`);
    }

    // Switch to Forbidden Flesh & Flame Tab
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="endgame-tab-forbidden"]')`, 'Switch to Forbidden Flesh & Flame tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="forbidden-notable-row"]'))`, 'Forbidden sibling notables');
    const forbiddenNames = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="forbidden-notable-row"]')).map(el => el.dataset.notableEn)`);
    if (!forbiddenNames.includes('Fatal Flourish') || !forbiddenNames.includes('Headsman') ||
        forbiddenNames.some(n => ['Mastermind of Discord', 'Nine Lives', 'Harness the Void'].includes(n))) {
      issues.push(`Duelist Forbidden notables failed base-class sibling filter: ${JSON.stringify(forbiddenNames)}`);
    }

    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="forbidden-search-input"]')`, 'Focus Forbidden search');
    await cdp.send('Input.insertText', { text: '致命华舞' });
    const fatalRow = `document.querySelector('[data-testid="forbidden-notable-row"][data-notable-en="Fatal Flourish"]')`;
    const ffPreview = `document.querySelector('[data-testid="forbidden-worker-preview"]')`;
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="forbidden-notable-row"]').length === 1 &&
      Boolean(${fatalRow})`, 'Filtered Fatal Flourish notable');
    // The banner is reused. Observe the reset before clicking so even a fast worker cannot hide it between polls.
    await cdp.evaluate(`(() => {
      const row = ${fatalRow};
      const preview = ${ffPreview};
      const selected = () => row.getAttribute('aria-pressed') === 'true';
      window.__fatalPreviewStarted = selected();
      if (window.__fatalPreviewStarted) return;
      const observer = new MutationObserver(() => {
        if (selected() && preview.dataset.ready === 'false') {
          window.__fatalPreviewStarted = true;
          observer.disconnect();
        }
      });
      observer.observe(row, { attributeFilter: ['aria-pressed'] });
      observer.observe(preview, { attributeFilter: ['data-ready'] });
    })()`);
    await cdpClick(cdp, viewport, fatalRow, 'Select Fatal Flourish');
    const ffPreviewText = await waitForBrowser(cdp, `window.__fatalPreviewStarted &&
      ${fatalRow}?.getAttribute('aria-pressed') === 'true' && ${ffPreview}?.dataset.ready === 'true' &&
      ${ffPreview}.textContent`, 'Fatal Flourish Worker preview', 60_000);
    if (!/DPS \+\d+\.\d+% · EHP [+-]?\d+\.\d+%/.test(ffPreviewText)) {
      issues.push(`Expected positive DPS Forbidden preview for Fatal Flourish, got "${ffPreviewText}"`);
    }
    await inspectFunctionalTab(cdp, `Forbidden builder CN ${viewport.name}`, issues);
    if (await cdp.evaluate(`(() => { const m = document.querySelector('[data-testid="endgame-jewel-builder-modal"]'); return m.scrollWidth > m.clientWidth; })()`)) {
      issues.push('Forbidden builder modal horizontal overflow');
    }

    // Copy Forbidden Flame Trade URL check
    const ffTradeUrl = await withClipboardLock(cdp, async () => {
      await cdp.evaluate(`navigator.clipboard.writeText('forbidden-trade-sentinel')`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="forbidden-copy-flame-trade-btn"]')`, 'Copy Forbidden Flame Trade URL');
      await waitForBrowser(cdp, `/禁断之火|Forbidden Flame/.test(document.querySelector('[data-testid="endgame-jewel-notice"]')?.textContent || '')`, 'Forbidden Flame Trade copy notice');
      return await cdp.evaluate(`navigator.clipboard.readText()`);
    });
    if (!ffTradeUrl.startsWith('https://poe.game.qq.com/trade/search?q=') || ffTradeUrl.includes('/Standard')) {
      issues.push(`Invalid Forbidden Flame Trade URL: ${ffTradeUrl}`);
    } else {
      const ffPayload = JSON.parse(decodeURIComponent(new URL(ffTradeUrl).searchParams.get('q') || '{}'));
      if (ffPayload?.query?.name !== '禁断之火' || !String(ffPayload?.query?.stats?.[0]?.filters?.[0]?.id || '').startsWith('explicit.stat_1190333629|')) {
        issues.push(`Invalid Forbidden Flame Trade JSON payload: ${JSON.stringify(ffPayload)}`);
      }
    }

    // 1-click equip Forbidden pair into sockets #54127 & #61834 and verify live DPS jump
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="forbidden-equip-pair-btn"]')`, '1-click equip Forbidden pair');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="endgame-jewel-close-btn"]')`, 'Close Endgame Jewel Builder');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="endgame-jewel-builder-modal"]') && window.__WEBPOB_STATE__?.().calcReady`, 'Forbidden pair calc ready');
    const afterFfCalc = await settledCalcSnapshot(cdp);
    if (!(afterFfCalc.totalDps > beforeCalc.totalDps * 1.08)) {
      issues.push(`Expected Fatal Flourish Forbidden pair to boost DPS >8% (${beforeCalc.totalDps} -> ${afterFfCalc.totalDps})`);
    }
    const socketedPairNames = await cdp.evaluate(`(() => {
      const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
      return [54127, 61834].map(sid => b.items[b.tree.socketedJewels?.[sid]]?.name).sort();
    })()`);
    if (JSON.stringify(socketedPairNames) !== JSON.stringify(['Forbidden Flame', 'Forbidden Flesh'])) {
      issues.push(`Expected Forbidden Flame & Flesh in sockets 54127 & 61834, got ${JSON.stringify(socketedPairNames)}`);
    }

    // Verify Traditional Chinese (zh-TW) rendering of the modal with zero Simplified leaks & zero overflow
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW` });
    await waitForBrowser(cdp, `document.documentElement?.lang === 'zh-TW' && window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__().dataLoading`, 'TW equipped Forbidden build');
    await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, navButton(itemsNav['zh-TW']), 'TW Items tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="open-endgame-jewel-builder-btn"]'))`, 'TW Endgame Jewel Builder button');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="open-endgame-jewel-builder-btn"]')`, 'Open TW Endgame Jewel Builder');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="endgame-jewel-builder-modal"]'))`, 'TW Builder modal');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="endgame-tab-forbidden"]')`, 'TW Forbidden tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="forbidden-notable-row"]'))`, 'TW Forbidden notables');
    const twSnap = await inspectFunctionalTab(cdp, `Endgame Jewel Builder TW ${viewport.name}`, issues);
    if (!twSnap.text.includes('看守之眼') || !twSnap.text.includes('禁斷之肉')) {
      issues.push('TW Endgame Jewel Builder missing Traditional Chinese terminology');
    }
    if (await cdp.evaluate(`(() => { const m = document.querySelector('[data-testid="endgame-jewel-builder-modal"]'); return m.scrollWidth > m.clientWidth; })()`)) {
      issues.push('TW Endgame Jewel Builder modal horizontal overflow');
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="endgame-jewel-close-btn"]')`, 'Close TW Endgame Jewel Builder');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="endgame-jewel-builder-modal"]')`, 'TW Builder modal closed');

    return {
      configEvidence,
      wePreviewText,
      ffPreviewText,
      beforeDps: beforeCalc.totalDps,
      afterFfDps: afterFfCalc.totalDps,
      beforeEhp: beforeCalc.effectiveHitPool,
      afterWeEhp: afterWeCalc.effectiveHitPool,
    };
  });
}

async function verifySkillsDpsSortAndSpectre(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const poe1Xml = `<PathOfBuilding><Build level="90" className="Witch" ascendClassName="Necromancer" ascendancyName="Necromancer" mainSocketGroup="1" activeWeaponSet="1"/><Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="3" nodes="54447"/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Body Armour" mainActiveSkill="1" label="Main Arc"><Gem nameSpec="Arc" level="20" quality="0" enabled="true"/><Gem nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/></Skill><Skill enabled="true" slot="Helmet" mainActiveSkill="1" label="Support Spectres"><Gem nameSpec="Raise Spectre" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills><Items activeItemSet="1"><ItemSet id="1"/></Items><Config activeConfigSet="1"><ConfigSet id="1"/></Config><Notes/></PathOfBuilding>`;
    const poe2Xml = `<PathOfBuilding2><Build level="90" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver" mainSocketGroup="1" activeWeaponSet="1"/><Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="1" nodes="54447"/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1" label="Main Spark"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="0" enabled="true"/><Gem nameSpec="Controlled Destruction" level="1" quality="0" enabled="true"/></Skill><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1" label="Beast Companion"><Gem gemId="poe2_tamebeast" nameSpec="Tame Beast" level="20" quality="0" enabled="true"/></Skill><Skill enabled="true" set1="true" set2="true" mainActiveSkill="1" label="Bound Spectre"><Gem gemId="poe2_summonspectre" nameSpec="Summon Spectre" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills><Items activeItemSet="1"><ItemSet id="1"/></Items><Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+200 to Spirit"/></ConfigSet></Config><Notes/></PathOfBuilding2>`;

    const fixtures = [
      {
        game: 'poe1',
        code: deflateSync(poe1Xml).toString('base64url'),
        monsterQueryByLocale: { en: 'Pale Seraphim', 'zh-CN': '苍白', 'zh-TW': '蒼白' },
        expectedMonsterId: 'Metadata/Monsters/LeagueHellscape/PaleFaction/HellscapePaleElite1',
        expectedSelectorTitle: { en: 'Spectre:', 'zh-CN': '灵体选择:', 'zh-TW': '幽魂選擇:' },
      },
      {
        game: 'poe2',
        code: deflateSync(poe2Xml).toString('base64url'),
        monsterQueryByLocale: { en: 'Bramble Rhoa', 'zh-CN': '荆棘恐喙鸟', 'zh-TW': '刺荊恐喙鳥' },
        expectedMonsterId: 'Metadata/Monsters/StonebackRhoa/BrambleRhoa',
        expectedSelectorTitle: { en: 'Beast Companion:', 'zh-CN': '野兽伙伴:', 'zh-TW': '野獸盟友:' },
      },
    ];

    const triggerUndo = async () => {
      if (viewport.mobile) {
        const menuBtn = `Array.from(document.querySelectorAll('header button[aria-expanded]')).find(b => b.getAttribute('data-testid') !== 'mobile-lang-btn')`;
        await cdpClick(cdp, viewport, menuBtn, 'Open mobile menu for Undo');
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-undo-btn"]')`, 'Mobile Undo');
        await cdpClick(cdp, viewport, menuBtn, 'Close mobile menu after Undo');
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('button[title*="Ctrl/Cmd+Z"]')`, 'Desktop Undo');
      }
    };

    const records = [];
    for (const fx of fixtures.filter(fx => gameFilter === 'all' || fx.game === gameFilter)) {
      for (const locale of ['en', 'zh-CN', 'zh-TW']) {
        await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
        await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}#pob=${fx.code}` });
        await waitForBrowser(
          cdp,
          `(() => {
            const s = window.__WEBPOB_STATE__?.();
            return document.documentElement?.lang === ${JSON.stringify(locale)} && s && !s.dataLoading && s.calcReady === true && s.build.game === ${JSON.stringify(fx.game)} && !s.build.id.startsWith('sample-');
          })()`,
          `${fx.game} ${locale} skills fixture import`,
        );
        const skillsTabLabel = locale === 'en' ? 'Skills' : '技能';
        const skillsHeading = locale === 'en' ? 'Skill Socket Groups' : locale === 'zh-TW' ? '技能串連組' : '技能连接组';
        await cdpClick(cdp, viewport, navButton(skillsTabLabel), `${fx.game} ${locale} Skills tab`);
        await waitForBrowser(
          cdp,
          `window.__WEBPOB_STATE__().activeTab === 'skills' && Array.from(document.querySelectorAll('main h2')).some(el => el.textContent.trim() === ${JSON.stringify(skillsHeading)})`,
          `${fx.game} ${locale} Skills panel`,
        );
        await inspectFunctionalTab(cdp, `${fx.game} ${locale} Skills initial ${viewport.name}`, issues);

        const initialCalc = await settledCalcSnapshot(cdp);

        // Top search must open the official catalog in every game, locale and viewport.
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-top-gem-search-input"]')`, `${fx.game} ${locale} open skill catalog`);
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="gem-engraving-panel"]') && document.querySelector('[data-testid="engraving-detail-card"]'))`, `${fx.game} ${locale} engraving catalog and initial detail`);
        const engravingAudit = await cdp.evaluate(`(() => {
          const panel = document.querySelector('[data-testid="gem-engraving-panel"]');
          const rows = Array.from(panel.querySelectorAll('[data-testid="engraving-tier-row"]'));
          return {
            overflow: panel.scrollWidth > panel.clientWidth + 1,
            rowCount: rows.length,
            tileCount: panel.querySelectorAll('[data-testid="engraving-gem-tile"]').length,
            tierBadges: rows.flatMap(row => Array.from(row.querySelectorAll('*')).map(el => el.textContent.trim()))
              .filter(text => /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX)$/.test(text)),
          };
        })()`);
        if (engravingAudit.overflow || engravingAudit.rowCount < 1 || engravingAudit.tileCount < 3) {
          issues.push(`${fx.game} ${locale} ${viewport.name}: unexpected engraving catalog layout ${JSON.stringify(engravingAudit)}`);
        }
        if (fx.game === 'poe2' && engravingAudit.tierBadges.length === 0) {
          issues.push(`${fx.game} ${locale} ${viewport.name}: engraving catalog missing Roman numeral tier badges`);
        }
        const secondEngravingGemId = await cdp.evaluate(`document.querySelectorAll('[data-testid="engraving-gem-tile"]')[1]?.getAttribute('data-gem-id')`);
        if (!secondEngravingGemId) throw new Error(`${fx.game} ${locale}: second engraving tile has no gem identity`);
        await cdpClick(cdp, viewport, `document.querySelectorAll('[data-testid="engraving-gem-tile"]')[1]`, `${fx.game} ${locale} inspect second catalog gem`);
        await waitForBrowser(cdp, `document.querySelector('[data-testid="engraving-detail-card"]')?.getAttribute('data-gem-id') === ${JSON.stringify(secondEngravingGemId)} && Boolean(document.querySelector('[data-testid="engraving-detail-stats"]'))`, `${fx.game} ${locale} selected catalog gem details`);
        const engravingDetail = await cdp.evaluate(`(() => {
          const detail = document.querySelector('[data-testid="engraving-detail-card"]');
          return {
            text: detail.textContent,
            description: detail.querySelector('[data-testid="engraving-detail-description"]')?.textContent ?? null,
          };
        })()`);
        if (/\[[^\]]+\|[^\]]+\]/.test(engravingDetail.text)) {
          issues.push(`${fx.game} ${locale}: raw bracket markup in engraving detail`);
        }
        if (locale !== 'en' && engravingDetail.description !== null && !HAS_CJK_RE.test(engravingDetail.description)) {
          issues.push(`${fx.game} ${locale}: engraving description missing localized CJK text`);
        }
        await inspectFunctionalTab(cdp, `${fx.game} ${locale} engraving ${viewport.name}`, issues);
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="close-gem-engraving-btn"]')`, `${fx.game} ${locale} close skill catalog`);
        await waitForBrowser(cdp, `!document.querySelector('[data-testid="gem-engraving-panel"]')`, `${fx.game} ${locale} engraving catalog closed`);

        // 1. Open Group 1 gem picker & toggle "Sort by DPS / 按 DPS 排序" ON via real cdpClick
        const group1Card = `document.querySelectorAll('[data-testid="skill-group-card"]')[0]`;
        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="gem-picker-toggle-btn"]')`,
          `${fx.game} ${locale} open gem picker`,
        );
        await waitForBrowser(
          cdp,
          `Boolean((${group1Card}).querySelector('[data-testid="gem-picker-dropdown"]'))`,
          `${fx.game} ${locale} gem picker dropdown`,
        );
        if (!await cdp.evaluate(`(${group1Card}).querySelector('[data-testid="gem-picker-category-support"]')?.getAttribute('aria-pressed') === 'true'`)) {
          issues.push(`${fx.game} ${locale}: skill card with an active gem did not default to supports`);
        }

        const expectedCurrentClass = fx.game === 'poe2' ? 'Sorceress' : 'Witch';
        const initialClassBarAudit = await cdp.evaluate(`(() => {
          const card = ${group1Card};
          const bar = card.querySelector('[data-testid="gem-picker-class-bar"]');
          const allBtn = card.querySelector('[data-testid="gem-picker-class-all"]');
          const curBtn = card.querySelector('[data-testid="gem-picker-class-${expectedCurrentClass}"]');
          return bar ? {
            overflow: bar.scrollWidth > bar.clientWidth + 1,
            allPressed: allBtn?.getAttribute('aria-pressed'),
            curCurrent: curBtn?.getAttribute('data-current-class'),
            pillCount: bar.querySelectorAll('button[data-testid^="gem-picker-class-"]').length,
          } : null;
        })()`);
        const expectedPillCount = fx.game === 'poe2' ? 11 : 8;
        if (
          !initialClassBarAudit ||
          initialClassBarAudit.overflow ||
          initialClassBarAudit.allPressed !== 'true' ||
          initialClassBarAudit.curCurrent !== 'true' ||
          initialClassBarAudit.pillCount !== expectedPillCount
        ) {
          issues.push(`${fx.game} ${locale} ${viewport.name}: unexpected class filter bar ${JSON.stringify(initialClassBarAudit)}`);
        }

        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="gem-picker-class-${expectedCurrentClass}"]')`,
          `${fx.game} ${locale} filter by current class ${expectedCurrentClass}`,
        );
        await waitForBrowser(
          cdp,
          `(${group1Card}).querySelector('[data-testid="gem-picker-class-${expectedCurrentClass}"]')?.getAttribute('aria-pressed') === 'true'`,
          `${fx.game} ${locale} class filter pressed`,
        );
        const classFilteredAudit = await cdp.evaluate(`(() => {
          const card = ${group1Card};
          const opts = Array.from(card.querySelectorAll('[data-testid="gem-picker-option"]'));
          const badges = Array.from(card.querySelectorAll('[data-testid="gem-picker-archetype-badge"]')).map(el => el.textContent.trim());
          return { optionCount: opts.length, badges };
        })()`);
        if (classFilteredAudit.optionCount < 3) {
          issues.push(`${fx.game} ${locale}: expected >= 3 gems under ${expectedCurrentClass}, got ${classFilteredAudit.optionCount}`);
        }
        if (fx.game === 'poe2' && (!classFilteredAudit.badges.some((b) => /^T\d+/.test(b)) || classFilteredAudit.badges.some((b) => /\[[^\]]+\|[^\]]+\]/.test(b)))) {
          issues.push(`${fx.game} ${locale}: unexpected PoE 2 archetype badges ${JSON.stringify(classFilteredAudit.badges.slice(0, 5))}`);
        }
        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="gem-picker-class-${expectedCurrentClass}"]')`,
          `${fx.game} ${locale} toggle class filter back to All`,
        );
        await waitForBrowser(
          cdp,
          `(${group1Card}).querySelector('[data-testid="gem-picker-class-all"]')?.getAttribute('aria-pressed') === 'true'`,
          `${fx.game} ${locale} class filter reset to All`,
        );

        const sortBtnState = await cdp.evaluate(`(() => {
          const btn = (${group1Card}).querySelector('[data-testid="gem-picker-sort-dps-toggle"]');
          return btn ? { pressed: btn.getAttribute('aria-pressed'), text: btn.textContent.trim() } : null;
        })()`);
        const expectedSortLabel = locale === 'en' ? 'Sort by DPS' : '按 DPS 排序';
        if (!sortBtnState || sortBtnState.pressed !== 'false' || sortBtnState.text !== expectedSortLabel) {
          issues.push(`${fx.game} ${locale}: unexpected initial sort toggle state ${JSON.stringify(sortBtnState)}`);
        }

        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="gem-picker-sort-dps-toggle"]')`,
          `${fx.game} ${locale} toggle Sort by DPS ON`,
        );
        await waitForBrowser(
          cdp,
          `(() => {
            const card = ${group1Card};
            const btn = card.querySelector('[data-testid="gem-picker-sort-dps-toggle"]');
            const deltas = card.querySelectorAll('[data-testid="gem-picker-dps-delta"]');
            const loading = card.querySelector('[data-testid="gem-picker-dps-loading"]');
            return btn?.getAttribute('aria-pressed') === 'true' && !loading && deltas.length >= 3;
          })()`,
          `${fx.game} ${locale} worker DPS ranking in picker`,
          30_000,
        );

        const pickerAudit = await cdp.evaluate(`(() => {
          const card = ${group1Card};
          const dropdown = card.querySelector('[data-testid="gem-picker-dropdown"]');
          const options = Array.from(card.querySelectorAll('[data-testid="gem-picker-option"]')).slice(0, 8);
          const parsed = options.map(opt => {
            const name = opt.querySelector('.font-medium')?.textContent.trim() || '';
            const deltaText = opt.querySelector('[data-testid="gem-picker-dps-delta"]')?.textContent.trim() || '';
            const numMatch = deltaText.match(/^([+-]?[\\d,]+)\\s*\\(/);
            const absVal = numMatch ? Number(numMatch[1].replace(/,/g, '')) : NaN;
            return { name, deltaText, absVal };
          });
          return {
            overflow: dropdown ? dropdown.scrollWidth > dropdown.clientWidth : true,
            parsed,
          };
        })()`);
        if (pickerAudit.overflow) {
          issues.push(`${fx.game} ${locale} ${viewport.name}: gem picker dropdown horizontal overflow`);
        }
        const rankedRows = pickerAudit.parsed.filter((r) => Number.isFinite(r.absVal));
        if (rankedRows.length < 3 || !(rankedRows[0].absVal > 0)) {
          issues.push(`${fx.game} ${locale}: expected >= 3 positive ranked supports, got ${JSON.stringify(pickerAudit.parsed)}`);
        }
        for (let i = 1; i < rankedRows.length; i++) {
          if (rankedRows[i - 1].absVal < rankedRows[i].absVal) {
            issues.push(`${fx.game} ${locale}: DPS sort order violation (${rankedRows[i - 1].absVal} < ${rankedRows[i].absVal})`);
          }
        }
        if (locale !== 'en') {
          for (const row of rankedRows) {
            if (!HAS_CJK_RE.test(row.name)) {
              issues.push(`${fx.game} ${locale}: raw English gem name leak in sorted picker: "${row.name}"`);
            }
          }
        }
        await inspectFunctionalTab(cdp, `${fx.game} ${locale} picker sorted ${viewport.name}`, issues);

        // One-click Add top ranked support from picker & verify live DPS increase
        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelectorAll('[data-testid="gem-picker-option"]')[0]`,
          `${fx.game} ${locale} add top DPS support`,
        );
        await waitForBrowser(
          cdp,
          `!(${group1Card}).querySelector('[data-testid="gem-picker-dropdown"]') && window.__WEBPOB_STATE__().calcReady`,
          `${fx.game} ${locale} picker closes & recalculates`,
        );
        const afterAddCalc = await settledCalcSnapshot(cdp);
        if (!(afterAddCalc.totalDps > initialCalc.totalDps)) {
          issues.push(`${fx.game} ${locale}: adding top ranked support did not increase DPS (${initialCalc.totalDps} -> ${afterAddCalc.totalDps})`);
        }

        // 2. Exercise Quick Compare / One-Click Replace Drawer (`quick-replace-support-btn`)
        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="quick-replace-support-btn"]')`,
          `${fx.game} ${locale} open Quick Replace support drawer`,
        );
        await waitForBrowser(
          cdp,
          `(() => {
            const card = ${group1Card};
            return Boolean(card.querySelector('[data-testid="rank-supports-drawer"]')) &&
              !card.querySelector('[data-testid="rank-supports-loading"]') &&
              card.querySelectorAll('[data-testid="ranked-support-card"]').length > 0;
          })()`,
          `${fx.game} ${locale} Quick Replace cards`,
          30_000,
        );
        await inspectFunctionalTab(cdp, `${fx.game} ${locale} replace drawer ${viewport.name}`, issues);
        await cdpClick(
          cdp,
          viewport,
          `(${group1Card}).querySelector('[data-testid="rank-supports-toggle-btn"]')`,
          `${fx.game} ${locale} close Quick Replace drawer`,
        );
        await waitForBrowser(
          cdp,
          `!(${group1Card}).querySelector('[data-testid="rank-supports-drawer"]')`,
          `${fx.game} ${locale} drawer closed`,
        );

        // 3. Exercise Spectre (PoE 1) / Beast Companion (PoE 2) Searchable Trilingual Selector
        const group2Card = `document.querySelectorAll('[data-testid="skill-group-card"]')[1]`;
        const triggerTitle = await cdp.evaluate(
          `(${group2Card}).querySelector('[data-testid="spectre-selector-trigger"]')?.textContent || ''`,
        );
        if (!triggerTitle.includes(fx.expectedSelectorTitle[locale])) {
          issues.push(`${fx.game} ${locale}: expected selector title "${fx.expectedSelectorTitle[locale]}", got "${triggerTitle}"`);
        }

        await cdpClick(
          cdp,
          viewport,
          `(${group2Card}).querySelector('[data-testid="spectre-selector-trigger"]')`,
          `${fx.game} ${locale} open Spectre/Companion selector`,
        );
        const minExpectedOptions = fx.game === 'poe2' ? 10 : 8;
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="spectre-selector-panel"]')) &&
            !document.querySelector('[data-testid="poe2-spectre-loading"]') &&
            document.querySelectorAll('[data-testid="spectre-option"]').length >= ${minExpectedOptions}`,
          `${fx.game} ${locale} Spectre/Companion options`,
        );
        await inspectFunctionalTab(cdp, `${fx.game} ${locale} spectre panel ${viewport.name}`, issues);

        if (fx.game === 'poe2') {
          const modalOverflow = await cdp.evaluate(`(() => {
            const m = document.querySelector('[data-testid="poe2-spectre-picker-modal"]');
            return !m || m.scrollWidth > m.clientWidth + 1;
          })()`);
          if (modalOverflow) {
            issues.push(`poe2 ${locale} ${viewport.name}: Companion modal horizontal overflow or missing`);
          }
        }

        if (locale !== 'en') {
          const nonCjkMonsters = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="spectre-option"] .font-semibold'))
            .map(el => el.textContent.trim()).filter(t => !/[\\u4e00-\\u9fff]/.test(t))`);
          if (nonCjkMonsters.length > 0) {
            issues.push(`${fx.game} ${locale}: untranslated monster names: ${nonCjkMonsters.join(', ')}`);
          }
          if (fx.game === 'poe2') {
            const rawEnChips = await cdp.evaluate(`(() => {
              const panel = document.querySelector('[data-testid="spectre-selector-panel"]');
              const txt = panel?.textContent || '';
              return /\\b(?:HP|DMG)\\s+\\d/.test(txt);
            })()`);
            if (rawEnChips) {
              issues.push(`poe2 ${locale}: raw English HP/DMG stat chips leaked in Spectre/Companion modal`);
            }
          }
        }

        await fillControl(
          cdp,
          `document.querySelector('[data-testid="spectre-search-input"]')`,
          fx.monsterQueryByLocale[locale],
        );
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="spectre-option"][data-monster-id="${fx.expectedMonsterId}"]'))`,
          `${fx.game} ${locale} filtered monster option`,
        );
        const beforeSpectreCalc = await settledCalcSnapshot(cdp);
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="spectre-option"][data-monster-id="${fx.expectedMonsterId}"]')`,
          `${fx.game} ${locale} select Spectre/Companion`,
        );
        await waitForBrowser(
          cdp,
          `!document.querySelector('[data-testid="spectre-selector-panel"]') && !document.querySelector('[data-testid="poe2-spectre-picker-modal"]') && window.__WEBPOB_STATE__().calcReady`,
          `${fx.game} ${locale} Spectre/Companion applied`,
        );
        const afterSpectreCalc = await settledCalcSnapshot(cdp);
        if (fx.game === 'poe1' && !(afterSpectreCalc.totalDps > beforeSpectreCalc.totalDps)) {
          issues.push(`${fx.game} ${locale}: selecting ${fx.expectedMonsterId} did not increase DPS (${beforeSpectreCalc.totalDps} -> ${afterSpectreCalc.totalDps})`);
        }
        if (fx.game === 'poe2') {
          if (!(afterSpectreCalc.spiritUnreserved < beforeSpectreCalc.spiritUnreserved)) {
            issues.push(`poe2 ${locale}: selecting Companion did not reserve Spirit (${beforeSpectreCalc.spiritUnreserved} -> ${afterSpectreCalc.spiritUnreserved})`);
          }
          if (afterSpectreCalc.totalDps !== beforeSpectreCalc.totalDps) {
            issues.push(`poe2 ${locale}: selecting base Beast Companion unexpectedly changed Spark DPS (${beforeSpectreCalc.totalDps} -> ${afterSpectreCalc.totalDps})`);
          }
        }
        const persistedMinion = await cdp.evaluate(
          `JSON.parse(localStorage.getItem('webpob_state_v1')).build.skills[1].gems[0].skillMinion`,
        );
        if (persistedMinion !== fx.expectedMonsterId) {
          issues.push(`${fx.game} ${locale}: expected persisted skillMinion=${fx.expectedMonsterId}, got ${persistedMinion}`);
        }

        // Undo restores prior Spectre/Companion selection & DPS
        await triggerUndo();
        await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady`, `${fx.game} ${locale} Undo Spectre/Companion`);
        const undoneCalc = await settledCalcSnapshot(cdp);
        const undoneMinion = await cdp.evaluate(
          `JSON.parse(localStorage.getItem('webpob_state_v1')).build.skills[1].gems[0].skillMinion ?? null`,
        );
        if (undoneMinion !== null || undoneCalc.totalDps !== beforeSpectreCalc.totalDps) {
          issues.push(`${fx.game} ${locale}: Undo failed to restore prior state (minion=${undoneMinion}, dps=${undoneCalc.totalDps} vs ${beforeSpectreCalc.totalDps})`);
        }

        // 4. Exercise PoE 2 Bound Spectre portaled modal (60 paginated options, trilingual search, skill dropdown, mobile label visibility)
        if (fx.game === 'poe2') {
          const group3Card = `document.querySelectorAll('[data-testid="skill-group-card"]')[2]`;
          const spectreQueryByLocale = { en: 'Vaal Guard', 'zh-CN': '瓦尔守卫', 'zh-TW': '瓦爾守衛' };
          const expectedSpectreId = 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving';

          await cdpClick(
            cdp,
            viewport,
            `(${group3Card}).querySelector('[data-testid="spectre-selector-trigger"]')`,
            `poe2 ${locale} open Bound Spectre modal`,
          );
          await waitForBrowser(
            cdp,
            `Boolean(document.querySelector('[data-testid="poe2-spectre-picker-modal"]')) &&
              Boolean(document.querySelector('[data-testid="spectre-selector-panel"]')) &&
              !document.querySelector('[data-testid="poe2-spectre-loading"]') &&
              document.querySelectorAll('[data-testid="spectre-option"]').length >= 10`,
            `poe2 ${locale} Bound Spectre modal options`,
          );
          const spectreModalAudit = await cdp.evaluate(`(() => {
            const m = document.querySelector('[data-testid="poe2-spectre-picker-modal"]');
            return {
              overflow: !m || m.scrollWidth > m.clientWidth + 1,
              optionCount: document.querySelectorAll('[data-testid="spectre-option"]').length,
            };
          })()`);
          if (spectreModalAudit.overflow || spectreModalAudit.optionCount < 10) {
            issues.push(`poe2 ${locale} ${viewport.name}: Bound Spectre modal audit failed ${JSON.stringify(spectreModalAudit)}`);
          }
          await inspectFunctionalTab(cdp, `poe2 ${locale} bound spectre modal ${viewport.name}`, issues);

          await fillControl(
            cdp,
            `document.querySelector('[data-testid="spectre-search-input"]')`,
            spectreQueryByLocale[locale],
          );
          await waitForBrowser(
            cdp,
            `Boolean(document.querySelector('[data-testid="spectre-option"][data-monster-id="${expectedSpectreId}"]'))`,
            `poe2 ${locale} filtered Bound Spectre option`,
          );
          await cdpClick(
            cdp,
            viewport,
            `document.querySelector('[data-testid="spectre-option"][data-monster-id="${expectedSpectreId}"]')`,
            `poe2 ${locale} select Bound Spectre`,
          );
          await waitForBrowser(
            cdp,
            `!document.querySelector('[data-testid="poe2-spectre-picker-modal"]') &&
              !document.querySelector('[data-testid="spectre-selector-panel"]') &&
              window.__WEBPOB_STATE__().calcReady`,
            `poe2 ${locale} Bound Spectre modal closed & applied`,
          );
          const selectedBarAudit = await cdp.evaluate(`(() => {
            const card = ${group3Card};
            const trigger = card?.querySelector('[data-testid="spectre-selector-trigger"]');
            const label = card?.querySelector('[data-testid="spectre-selected-label"]');
            const badge = trigger?.querySelector('.font-mono');
            const skillSelect = card?.querySelector('[data-testid="spectre-skill-select"]');
            const labelRect = label ? label.getBoundingClientRect() : null;
            const badgeRect = badge ? badge.getBoundingClientRect() : null;
            const labelOverlapsBadge = Boolean(
              labelRect &&
              badgeRect &&
              labelRect.right > badgeRect.left + 1 &&
              labelRect.bottom > badgeRect.top + 1 &&
              badgeRect.bottom > labelRect.top + 1
            );
            return {
              labelText: label?.textContent?.trim() || '',
              labelWidth: labelRect ? Math.round(labelRect.width) : 0,
              labelOverlapsBadge,
              skillValue: skillSelect ? skillSelect.value : null,
              cardOverflow: card ? card.scrollWidth > card.clientWidth + 1 : true,
            };
          })()`);
          if (
            !selectedBarAudit.labelText ||
            selectedBarAudit.labelWidth < 40 ||
            selectedBarAudit.labelOverlapsBadge ||
            selectedBarAudit.skillValue !== '1' ||
            selectedBarAudit.cardOverflow
          ) {
            issues.push(`poe2 ${locale} ${viewport.name}: Bound Spectre bar audit failed ${JSON.stringify(selectedBarAudit)}`);
          }
          await inspectFunctionalTab(cdp, `poe2 ${locale} bound spectre selected ${viewport.name}`, issues);
        }

        records.push({
          game: fx.game,
          locale,
          topAddedDps: afterAddCalc.totalDps - initialCalc.totalDps,
          spectreDpsGain: afterSpectreCalc.totalDps - beforeSpectreCalc.totalDps,
        });
      }
    }
    return { records };
  });
}

async function verifyPoe1BloodlineAscendancy(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('canvas')) && window.__WEBPOB_STATE__?.().build?.game === 'poe1' && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_STATE__?.().calcReady === true`,
      'PoE 1 build ready for Bloodline check',
    );

    const isMobile = viewport.mobile;
    const selectTestId = isMobile ? 'mobile-bloodline-ascendancy-select' : 'bloodline-ascendancy-select';
    const mobileMenuBtn = `Array.from(document.querySelectorAll('header button[aria-expanded]')).find(b => b.getClientRects().length && /菜单|菜單|選單|menu/i.test(b.getAttribute('aria-label') || ''))`;

    if (isMobile) {
      await waitForBrowser(cdp, `Boolean(${mobileMenuBtn})`, 'Mobile top menu button');
      await cdpClick(cdp, viewport, mobileMenuBtn, 'Open mobile top menu');
    }

    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="${selectTestId}"]'))`, `Bloodline selector ${selectTestId}`);

    // Open custom popover and verify >= 14 Bloodline options + zero horizontal overflow
    await cdpClick(
      cdp,
      viewport,
      `document.querySelector('[data-testid="${selectTestId}"]')`,
      `Open Bloodline menu ${selectTestId}`,
    );
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="${selectTestId}-menu"]'))`,
      `Bloodline menu ${selectTestId}-menu visible`,
    );
    const menuAudit = await cdp.evaluate(`(() => {
      const menu = document.querySelector('[data-testid="${selectTestId}-menu"]');
      const opts = menu ? menu.querySelectorAll('[role="option"]').length : 0;
      const mr = menu ? menu.getBoundingClientRect() : null;
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > window.innerWidth;
      const outOfViewport = mr ? (mr.left < -1 || mr.right > window.innerWidth + 1) : true;
      return { opts, overflow, outOfViewport };
    })()`);
    const optionCount = menuAudit.opts;
    if (optionCount < 14) {
      issues.push(`Expected >= 14 Bloodline options in ${selectTestId}-menu, got ${optionCount}`);
    }
    if (menuAudit.overflow || menuAudit.outOfViewport) {
      issues.push(`Bloodline menu overflowed viewport (${selectTestId}): ${JSON.stringify(menuAudit)}`);
    }

    // Select Warlock, Abyssal, then Aul Bloodline (奥尔血脉) via real popover clicks and verify zero overlapping node coordinates
    const bloodlineTargets = ['bloodline_warlock', 'bloodline_abyssal', 'bloodline_aul'];
    for (let i = 0; i < bloodlineTargets.length; i += 1) {
      const bloodlineId = bloodlineTargets[i];
      if (i > 0) {
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="${selectTestId}"]')`,
          `Re-open Bloodline menu for ${bloodlineId}`,
        );
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="${selectTestId}-menu"]'))`,
          `Bloodline menu reopened for ${bloodlineId}`,
        );
      }
      await cdpClick(
        cdp,
        viewport,
        `document.querySelector('[data-testid="${selectTestId}-option-${bloodlineId}"]')`,
        `Select Bloodline option ${bloodlineId}`,
      );
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="${selectTestId}-menu"]') && window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyId === '${bloodlineId}' && Boolean(window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyCenter)`,
        `Bloodline ${bloodlineId} rendered`,
      );
      const dupCount = await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.duplicateVisibleCoordCount ?? -1`);
      if (dupCount !== 0) {
        issues.push(`Bloodline ${bloodlineId} has overlapping visible nodes: duplicateVisibleCoordCount=${dupCount}`);
      }
    }

    await waitForBrowser(
      cdp,
      `JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build?.secondaryAscendancyId === 'bloodline_aul'`,
      'Persisted secondaryAscendancyId=bloodline_aul',
    );

    if (isMobile) {
      await cdpClick(cdp, viewport, mobileMenuBtn, 'Close mobile top menu');
      const toolsBtn = visible('[data-testid="mobile-tree-tools-btn"], button:has(svg.lucide-sliders-horizontal)');
      await waitForBrowser(cdp, `Boolean(${toolsBtn})`, 'Mobile tree tools button');
      await cdpClick(cdp, viewport, toolsBtn, 'Open mobile tree tools');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-focus-bloodline-btn"]'))`, 'Mobile Bloodline focus button');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-focus-bloodline-btn"]')`, 'Click mobile Bloodline focus button');
    } else {
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="focus-bloodline-btn"]'))`, 'Desktop Bloodline focus button');
      const btnText = await cdp.evaluate(`document.querySelector('[data-testid="focus-bloodline-btn"]')?.textContent || ''`);
      if (!btnText.includes('血脉')) {
        issues.push(`Expected Chinese Bloodline focus button, got "${btnText}"`);
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="focus-bloodline-btn"]')`, 'Click desktop Bloodline focus button');
    }

    await inspectFunctionalTab(cdp, `poe1 bloodline ${viewport.name}`, issues);

    // Part 2 (v0.5.5 H1 + H2): Open a Ranger/Deadeye build with unallocated Aul Bloodline (0 pts) + Crystallised Omniscience (1,911).
    // Initial viewport MUST stay focused on the main passive tree (NOT Aul Bloodline), duplicateVisibleCoordCount === 0,
    // and the left attributes panel MUST display Omniscience 1,911 across zh-CN / zh-TW / en with 0 overflow.
    const omniBloodlineXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="100" targetVersion="3_0" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" buildName="Omni Ranger"/>
  <Tree activeSpec="1">
    <Spec title="With Bloodline" classId="2" ascendClassId="2" secondaryAscendClassId="8" treeVersion="3_30" nodes="50459,39821,45035,52904,2094,59370,465"/>
    <Spec title="No Bloodline" classId="2" ascendClassId="2" treeVersion="3_30" nodes="50459,39821,45035,52904,2094,59370,465"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemLevel="20" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" slot="Weapon 1" mainActiveSkill="1">
        <Gem nameSpec="Tornado Shot" skillId="TornadoShot" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Crystallised Omniscience
Onyx Amulet
Implicits: 0
Modifiers to Attributes instead apply to Omniscience
+1% to all Elemental Resistances per 15 Omniscience
Penetrate 1% Elemental Resistances per 15 Omniscience
Attribute Requirements can be satisfied by 20% of Omniscience
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Placeholder name="customMods" string="+1891 to Dexterity"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`;
    const omniBloodlineCode = deflateSync(Buffer.from(omniBloodlineXml, 'utf8')).toString('base64url');

    for (const [lang, expectedLabel] of [['zh-CN', '全知'], ['zh-TW', '全知'], ['en', 'Omniscience']]) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${lang}#pob=${omniBloodlineCode}` });
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build?.classId === 'Ranger' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyId === 'bloodline_aul' && Boolean(window.__WEBPOB_TREE_METRICS__?.camera)`,
        `Omni + unallocated Bloodline build ready (${lang})`,
      );
      await sleep(500);
      const focusProbe = await cdp.evaluate(`(() => {
        const tm = window.__WEBPOB_TREE_METRICS__;
        const st = window.__WEBPOB_STATE__?.();
        const cam = tm?.camera;
        const sec = tm?.secondaryAscendancyCenter;
        const distToBloodline = cam && sec ? Math.hypot(cam.viewWorldX - sec.x, cam.viewWorldY - sec.y) : -1;
        return {
          dup: tm?.duplicateVisibleCoordCount ?? -1,
          viewWorldX: cam?.viewWorldX ?? null,
          viewWorldY: cam?.viewWorldY ?? null,
          secX: sec?.x ?? null,
          secY: sec?.y ?? null,
          distToBloodline: Math.round(distToBloodline),
          calcOmni: st?.calc?.omniscience ?? null,
        };
      })()`);

      if (focusProbe.dup !== 0) {
        issues.push(`Omni+Bloodline (${lang} ${viewport.name}) duplicateVisibleCoordCount=${focusProbe.dup} (expected 0)`);
      }
      if (focusProbe.distToBloodline < 2500 || (focusProbe.viewWorldY ?? 99999) > 9000) {
        issues.push(
          `Initial camera drifted toward unallocated Aul Bloodline on ${lang} ${viewport.name}: view=(${focusProbe.viewWorldX},${focusProbe.viewWorldY}), bloodline=(${focusProbe.secX},${focusProbe.secY}), dist=${focusProbe.distToBloodline}`,
        );
      }
      if (focusProbe.calcOmni !== 1911) {
        issues.push(`Expected calc.omniscience=1911 on ${lang}, got ${focusProbe.calcOmni}`);
      }

      if (lang === 'zh-CN') {
        // Clicking the Bloodline button must explicitly switch camera to Aul Bloodline
        if (isMobile) {
          const toolsBtn = visible('[data-testid="mobile-tree-tools-btn"], button:has(svg.lucide-sliders-horizontal)');
          await cdpClick(cdp, viewport, toolsBtn, 'Open mobile tools to click Bloodline');
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-focus-bloodline-btn"]'))`, 'Mobile Bloodline focus button (omni build)');
          await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-focus-bloodline-btn"]')`, 'Click mobile Bloodline focus button (omni build)');
        } else {
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="focus-bloodline-btn"]'))`, 'Desktop Bloodline focus button (omni build)');
          await cdpClick(cdp, viewport, `document.querySelector('[data-testid="focus-bloodline-btn"]')`, 'Click desktop Bloodline focus button (omni build)');
        }
        await sleep(550);
        const afterBloodlineClick = await cdp.evaluate(`(() => {
          const tm = window.__WEBPOB_TREE_METRICS__;
          const cam = tm?.camera;
          const sec = tm?.secondaryAscendancyCenter;
          return {
            dup: tm?.duplicateVisibleCoordCount ?? -1,
            dist: cam && sec ? Math.round(Math.hypot(cam.viewWorldX - sec.x, cam.viewWorldY - sec.y)) : 99999,
          };
        })()`);
        if (afterBloodlineClick.dist > 500 || afterBloodlineClick.dup !== 0) {
          issues.push(
            `Clicking Bloodline button did not focus Aul Bloodline cleanly on ${viewport.name}: dist=${afterBloodlineClick.dist}, dup=${afterBloodlineClick.dup}`,
          );
        }

        // Switching from a Bloodline-focused Spec A to a no-Bloodline Spec B MUST automatically re-center
        // back onto the main passive tree (never stranded in blank Bloodline space), and switching back to
        // Spec A (unallocated Bloodline) MUST remain focused on the main passive tree.
        const specSelectExpr = `document.querySelector('select[aria-label="天赋方案"], select[aria-label="Tree Spec"], select[aria-label="天賦方案"]')`;
        await waitForBrowser(cdp, `Boolean(${specSelectExpr}) && ${specSelectExpr}.options.length >= 2`, 'Multi-spec tree selector');
        await cdp.evaluate(`(() => {
          const sel = ${specSelectExpr};
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, '1');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await waitForBrowser(
          cdp,
          `window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyId === '' && window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyCenter === null`,
          'Switched to Spec 2 (no Bloodline)',
        );
        await sleep(300);
        const afterSpecNoBl = await cdp.evaluate(`(() => {
          const tm = window.__WEBPOB_TREE_METRICS__;
          return {
            dup: tm?.duplicateVisibleCoordCount ?? -1,
            viewWorldX: tm?.camera?.viewWorldX ?? null,
            viewWorldY: tm?.camera?.viewWorldY ?? null,
          };
        })()`);
        if (
          afterSpecNoBl.dup !== 0 ||
          afterSpecNoBl.viewWorldX === null ||
          afterSpecNoBl.viewWorldY === null ||
          afterSpecNoBl.viewWorldY > 6000 ||
          afterSpecNoBl.viewWorldX < 0
        ) {
          issues.push(
            `Switching to no-Bloodline spec left camera stranded off main tree on ${viewport.name}: ${JSON.stringify(afterSpecNoBl)}`,
          );
        }

        // Switch back to Spec 1 (unallocated Aul Bloodline) — camera must remain cleanly centered on main tree
        await cdp.evaluate(`(() => {
          const sel = ${specSelectExpr};
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, '0');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await waitForBrowser(
          cdp,
          `window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyId === 'bloodline_aul' && Boolean(window.__WEBPOB_TREE_METRICS__?.secondaryAscendancyCenter)`,
          'Switched back to Spec 1 (with unallocated Bloodline)',
        );
        await sleep(450);
        const afterSpecBackBl = await cdp.evaluate(`(() => {
          const tm = window.__WEBPOB_TREE_METRICS__;
          const cam = tm?.camera;
          const sec = tm?.secondaryAscendancyCenter;
          return {
            dup: tm?.duplicateVisibleCoordCount ?? -1,
            viewWorldX: cam?.viewWorldX ?? null,
            viewWorldY: cam?.viewWorldY ?? null,
            dist: cam && sec ? Math.round(Math.hypot(cam.viewWorldX - sec.x, cam.viewWorldY - sec.y)) : -1,
          };
        })()`);
        if (
          afterSpecBackBl.dup !== 0 ||
          afterSpecBackBl.dist < 2500 ||
          (afterSpecBackBl.viewWorldY ?? 99999) > 6000
        ) {
          issues.push(
            `Switching back to unallocated Bloodline spec drifted camera off main tree on ${viewport.name}: ${JSON.stringify(afterSpecBackBl)}`,
          );
        }
      }

      // Verify Omniscience card in sidebar (desktop) or mobile stats drawer
      if (isMobile) {
        const statsBtn = `Array.from(document.querySelectorAll('nav button')).find(b => b.getClientRects().length && /面板|Stats/.test(b.textContent || ''))`;
        await waitForBrowser(cdp, `Boolean(${statsBtn})`, `Mobile stats drawer button (${lang})`);
        await cdpClick(cdp, viewport, statsBtn, `Open mobile stats drawer (${lang})`);
      }
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="sidebar-omniscience-card"]'))`,
        `Sidebar Omniscience card visible (${lang})`,
      );
      const omniUi = await cdp.evaluate(`(() => {
        const card = document.querySelector('[data-testid="sidebar-omniscience-card"]');
        const val = document.querySelector('[data-testid="sidebar-omniscience-value"]');
        return {
          text: card?.textContent || '',
          valueText: val?.textContent?.trim() || '',
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > window.innerWidth,
        };
      })()`);
      if (!omniUi.text.includes(expectedLabel) || omniUi.valueText !== '1,911' || !omniUi.text.includes('+127%')) {
        issues.push(`Sidebar Omniscience card mismatch (${lang} ${viewport.name}): text="${omniUi.text}", value="${omniUi.valueText}"`);
      }
      if (omniUi.overflow) {
        issues.push(`Horizontal overflow with Omniscience card open (${lang} ${viewport.name})`);
      }
      if (isMobile) {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-stats-close"]')`, `Close mobile stats drawer (${lang})`);
      }
    }

    return { optionCount, selected: 'bloodline_aul', omniVerified: 1911 };
  });
}

async function verifyIssue21TreeCanvasLayout(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const evidence = {};
    const control = id => visible(`[data-testid="${id}"]`);
    const click = (id, label = id) => cdpClick(cdp, viewport, control(id), label);
    const press = async (key, code, windowsVirtualKeyCode) => {
      for (const type of ['keyDown', 'keyUp']) {
        await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
      }
    };
    const ready = async (game, locale) => {
      await waitForBrowser(cdp, `document.documentElement.lang === ${JSON.stringify(locale)} &&
        window.__WEBPOB_STATE__?.().build.game === ${JSON.stringify(game)} &&
        window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading &&
        document.querySelector('main canvas')?.getBoundingClientRect().width > 0`, `${game} ${locale} layout ready`);
      await cdp.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    };
    const switchGame = async (game, locale) => {
      if (await cdp.evaluate('window.__WEBPOB_STATE__?.().build.game') !== game) {
        await setMobileMenu(cdp, viewport, true);
        await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('header button')).find(b =>
          b.getClientRects().length && b.textContent.trim() === '${game === 'poe2' ? 'PoE 2' : 'PoE 1'}')`, `Switch to ${game}`);
        await setMobileMenu(cdp, viewport, false);
      }
      await ready(game, locale);
    };
    const measure = () => cdp.evaluate(`(() => {
      const rect = selector => {
        const el = Array.from(document.querySelectorAll(selector)).find(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      };
      return {
        header: rect('header'), nav: rect('nav'), aside: rect('aside'), canvas: rect('main canvas'),
        bar: rect('[data-testid="tree-top-bar"]'), camera: rect('[data-testid="tree-camera-controls"]'),
        spec: rect('[data-testid="tree-spec-bar"]'), overlay: rect('[data-testid="mobile-tree-top-overlay"]'),
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > innerWidth,
        width: innerWidth, height: innerHeight,
      };
    })()`);
    const checkDesktop = async label => {
      const m = await measure();
      if (!m.header || m.header.height <= 0 || m.header.height > 50 || !m.nav || m.nav.height <= 0 || m.nav.height > 38) {
        issues.push(`${label}: oversized/missing outer chrome: ${JSON.stringify({ header: m.header, nav: m.nav })}`);
      }
      if (!m.bar || m.bar.height <= 0 || m.bar.height > 46) issues.push(`${label}: tree top bar must be one row (<=46px): ${JSON.stringify(m.bar)}`);
      if (m.overflow) issues.push(`${label}: horizontal overflow`);
      if (!m.camera || !m.spec || !m.canvas || m.camera.width <= 0 || m.camera.height <= m.camera.width ||
          m.camera.right > m.canvas.right + 1 || m.canvas.right - m.camera.right > 32 ||
          m.camera.bottom > m.spec.y || m.spec.y - m.camera.bottom > 40 || m.camera.y < m.canvas.y) {
        issues.push(`${label}: camera cluster must be vertical at bottom-right above the spec bar: ${JSON.stringify({ camera: m.camera, spec: m.spec, canvas: m.canvas })}`);
      }
      await inspectFunctionalTab(cdp, label, issues);
      return m;
    };
    const checkTools = async (game, locale) => {
      await setTreeToolsOpen(cdp, viewport, true);
      const required = game === 'poe2'
        ? ['open-poe2-jewel-workshop-btn', 'tree-open-anoint-btn']
        : ['open-timeless-finder-btn', 'open-tattoo-modal-btn', 'tree-open-anoint-btn'];
      for (const id of required) await waitForBrowser(cdp, `Boolean(${control(id)})`, `${game} tools ${id}`);
      if (!viewport.mobile) {
        await waitForBrowser(cdp, `Boolean(${control('tree-tools-popover')})`, 'Desktop tree tools popover');
        for (const id of required) {
          if (!await cdp.evaluate(`(${control('tree-tools-popover')})?.contains(${control(id)})`)) issues.push(`${game}: ${id} is outside the tools popover`);
        }
      }
      if (game === 'poe2' && await cdp.evaluate(`document.querySelectorAll('[data-testid="open-tattoo-modal-btn"]').length !== 0`)) {
        issues.push('PoE 2 tools expose the PoE 1 tattoo editor');
      }
      await inspectFunctionalTab(cdp, `${game} ${locale} open tools`, issues);
      if (viewport.mobile) await setTreeToolsOpen(cdp, viewport, false);
      else {
        await press('Escape', 'Escape', 27);
        await waitForBrowser(cdp, `!(${control('tree-tools-popover')}) && (${control('tree-tools-menu-btn')})?.getAttribute('aria-expanded') === 'false'`, 'Escape closes tools popover');
      }
      await waitForBrowser(cdp, `!(${control(required[0])})`, 'Secondary tools hidden after closing menu');
      return required;
    };

    const game = gameFilter === 'poe1' ? 'poe1' : 'poe2';
    const locale = game === 'poe1' ? 'zh-TW' : 'zh-CN';
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await navigateToSample(cdp, locale, gameFilter);
    await waitForBrowser(cdp, 'window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__?.().dataLoading', 'Initial layout sample ready');
    await switchGame(game, locale);

    if (viewport.mobile) {
      const m = await measure();
      evidence.mobile = m;
      if (!m.overlay || m.overlay.height <= 0 || m.overlay.height > 115) issues.push(`Mobile tree top overlay must stay <=115px: ${JSON.stringify(m.overlay)}`);
      if (m.overflow) issues.push('Mobile tree has horizontal overflow');
      if (!await cdp.evaluate(`Boolean(document.querySelector('[data-testid="mobile-tree-tools-btn"] svg.lucide-sliders-horizontal'))`)) issues.push('Mobile tools trigger is missing its sliders icon');
      const hiddenTools = game === 'poe1'
        ? ['open-timeless-finder-btn', 'open-tattoo-modal-btn', 'tree-open-anoint-btn']
        : ['open-poe2-jewel-workshop-btn', 'tree-open-anoint-btn'];
      for (const id of hiddenTools) {
        if (await cdp.evaluate(`Boolean(${control(id)})`)) issues.push(`Closed mobile overlay exposes secondary tool ${id}`);
      }
      await inspectFunctionalTab(cdp, `${game === 'poe1' ? 'PoE 1' : 'PoE 2'} ${locale} compact mobile tree`, issues);
      evidence.mobileTools = await checkTools(game, locale);
      return evidence;
    }

    if (gameFilter === 'poe1') {
      evidence.poe1 = await checkDesktop('PoE 1 zh-TW 1440x860');
      evidence.poe1Tools = await checkTools('poe1', 'zh-TW');
      return evidence;
    }

    evidence.desktop = await checkDesktop('PoE 2 zh-CN 1440x860');
    evidence.poe2Tools = await checkTools('poe2', 'zh-CN');
    const expandedWidth = evidence.desktop.canvas.width;
    if (!evidence.desktop.aside?.height || !await cdp.evaluate(`(${control('desktop-stats-toggle')})?.getAttribute('aria-expanded') === 'true'`)) {
      throw new Error('Desktop stats sidebar must initially be expanded');
    }
    await click('desktop-stats-toggle', 'Collapse desktop stats');
    await waitForBrowser(cdp, `(${control('desktop-stats-toggle')})?.getAttribute('aria-expanded') === 'false' &&
      !(${visible('aside')}) && Boolean(${control('desktop-stats-collapsed-dps')}) &&
      document.querySelector('main canvas').getBoundingClientRect().width >= ${expandedWidth + 220}`, 'Collapsed stats reclaim at least 220px of canvas');
    const collapsedDps = await cdp.evaluate(`(${control('desktop-stats-collapsed-dps')}).textContent.trim()`);
    if (!collapsedDps || !/\d/.test(collapsedDps)) issues.push(`Collapsed stats show no numeric DPS: ${JSON.stringify(collapsedDps)}`);
    const persistedCollapsed = await cdp.evaluate(`localStorage.getItem('webpob:desktop-stats-collapsed')`);
    if (persistedCollapsed === null) issues.push('Desktop stats collapse preference was not persisted');
    evidence.collapsed = { ...(await measure()), dps: collapsedDps, persistedCollapsed };
    // CDP Page.reload is the runner's equivalent of page.reload().
    await cdp.send('Page.reload', { ignoreCache: true });
    await ready('poe2', 'zh-CN');
    await waitForBrowser(cdp, `(${control('desktop-stats-toggle')})?.getAttribute('aria-expanded') === 'false' &&
      !(${visible('aside')}) && Boolean(${control('desktop-stats-collapsed-dps')}) &&
      document.querySelector('main canvas').getBoundingClientRect().width >= ${expandedWidth + 220}`, 'Collapsed stats survive reload');
    await click('desktop-stats-toggle', 'Expand desktop stats again');
    await waitForBrowser(cdp, `(${control('desktop-stats-toggle')})?.getAttribute('aria-expanded') === 'true' &&
      Boolean(${visible('aside')}) && !(${control('desktop-stats-collapsed-dps')}) &&
      Math.abs(document.querySelector('main canvas').getBoundingClientRect().width - ${expandedWidth}) <= 2`, 'Expanded sidebar restores original canvas width');

    const checkFocus = async label => {
      await waitForBrowser(cdp, `Boolean(${control('tree-exit-focus-btn')}) &&
        ['header', 'nav', 'aside'].every(selector => Array.from(document.querySelectorAll(selector)).every(el => el.getBoundingClientRect().height === 0)) &&
        document.querySelector('main canvas').getBoundingClientRect().width >= innerWidth * 0.95 &&
        document.querySelector('main canvas').getBoundingClientRect().height >= innerHeight * 0.95`, label);
      const m = await measure();
      if (m.overflow || m.canvas.x < 0 || m.canvas.y < 0 || m.canvas.right > m.width + 1 || m.canvas.bottom > m.height + 1) issues.push(`${label}: focus canvas overflows the viewport`);
      return m;
    };
    const checkExitedFocus = async () => {
      await waitForBrowser(cdp, `!(${control('tree-exit-focus-btn')}) && Boolean(${visible('header')}) &&
        Boolean(${visible('nav')}) && Boolean(${visible('aside')})`, 'Focus exit restores outer chrome and sidebar');
    };
    await click('tree-focus-mode-btn', 'Enter Focus Canvas Mode');
    evidence.focus = await checkFocus('Focus button hides chrome and fills at least 95% of both viewport dimensions');
    await press('Escape', 'Escape', 27);
    await checkExitedFocus();
    await cdp.evaluate('document.activeElement?.blur()');
    await press('f', 'KeyF', 70);
    await checkFocus('F enters Focus Canvas Mode');
    await click('tree-exit-focus-btn', 'Exit Focus Canvas Mode using button');
    await checkExitedFocus();
    await cdp.evaluate('document.activeElement?.blur()');
    await press('f', 'KeyF', 70);
    await checkFocus('F re-enters Focus Canvas Mode');
    await press('f', 'KeyF', 70);
    await checkExitedFocus();
    // Typing in search must never invoke the global focus shortcut.
    await click('tree-search-input', 'Focus tree search before typing F');
    await press('f', 'KeyF', 70);
    if (await cdp.evaluate(`Boolean(${control('tree-exit-focus-btn')})`)) issues.push('F in tree search incorrectly entered Focus Canvas Mode');
    await fillControl(cdp, control('tree-search-input'), '');
    await cdp.evaluate('document.activeElement?.blur()');

    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await waitForBrowser(cdp, 'innerWidth === 1280 && innerHeight === 720', 'Windows laptop viewport');
      await ready('poe2', 'zh-CN');
      evidence.laptop = await checkDesktop('PoE 2 zh-CN 1280x720');
      const search = await cdp.evaluate(`(() => {
        const el = ${control('tree-search-input')};
        if (!el || !el.placeholder) return null;
        const cs = getComputedStyle(el), r = el.getBoundingClientRect();
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = cs.font || (cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily);
        return { placeholder: el.placeholder, textWidth: ctx.measureText(el.placeholder).width,
          available: el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0'),
          left: r.left, right: r.right, viewportWidth: innerWidth };
      })()`);
      if (!search || search.available <= 0 || search.textWidth > search.available + 2 || search.left < 0 || search.right > search.viewportWidth) issues.push(`1280x720 tree search placeholder clipped/missing: ${JSON.stringify(search)}`);
      evidence.laptopSearch = search;

      // Verify narrow desktop widths (1024px & 768px with expanded sidebar) switch cleanly to the
      // compact overlay with zero pairwise bounding-rect overlap and zero horizontal overflow.
      const checkPairwiseNonOverlap = async (label, containerTestId) => {
        const audit = await cdp.evaluate(`(() => {
          const root = document.querySelector('[data-testid="${containerTestId}"]');
          if (!root || !root.getClientRects().length) return { visible: false, overlaps: [], overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
          const els = Array.from(root.querySelectorAll('input, button, select')).filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1;
          });
          const overlaps = [];
          for (let i = 0; i < els.length; i++) {
            const a = els[i].getBoundingClientRect();
            for (let j = i + 1; j < els.length; j++) {
              const b = els[j].getBoundingClientRect();
              const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (xOverlap > 1 && yOverlap > 1) {
                overlaps.push({ a: els[i].dataset.testid || els[i].textContent?.trim(), b: els[j].dataset.testid || els[j].textContent?.trim(), xOverlap, yOverlap });
              }
            }
          }
          return { visible: true, count: els.length, overlaps, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
        })()`);
        if (!audit.visible || audit.overflow || audit.overlaps.length > 0) {
          issues.push(`${label} narrow-desktop toolbar overlap/overflow: ${JSON.stringify(audit)}`);
        }
        return audit;
      };
      evidence.laptopNonOverlap = await checkPairwiseNonOverlap('PoE 2 zh-CN 1280x720', 'tree-top-bar');
      for (const narrowW of [1024, 768]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: narrowW, height: 860, deviceScaleFactor: 1, mobile: false });
        await waitForBrowser(cdp, `innerWidth === ${narrowW}`, `narrow desktop ${narrowW}px`);
        evidence[`narrow_${narrowW}`] = await checkPairwiseNonOverlap(`PoE 2 zh-CN ${narrowW}x860`, 'mobile-tree-top-overlay');
      }
      // At 768x860 with expanded sidebar and populated PoE 2 points strip, open the Keystones drawer
      // via compact Tools and verify it clears BOTH the two-row compact overlay AND camera controls.
      const verifyOpenKeystonesAt768 = async (label) => {
        await click('mobile-tree-tools-btn', `Open compact Tools at 768x860 (${label})`);
        const openKeystonesAt768 = `Array.from(document.querySelectorAll('[data-testid="mobile-tree-top-overlay"] button')).find(b => b.getClientRects().length && /基石|Keystones/.test(b.textContent || ''))`;
        await waitForBrowser(cdp, `Boolean(${openKeystonesAt768})`, `Compact Keystones drawer button at 768px (${label})`);
        await cdpClick(cdp, viewport, openKeystonesAt768, `Open Keystones drawer at 768x860 (${label})`);
        await waitForBrowser(cdp, `Boolean(${control('tree-jump-drawer')})`, `Keystones drawer open at 768x860 (${label})`);
        await waitForBrowser(
          cdp,
          `(() => {
            const cam = document.querySelector('[data-testid="tree-camera-controls"]');
            if (!cam) return false;
            const running = typeof cam.getAnimations === 'function' ? cam.getAnimations().filter(a => a.playState === 'running') : [];
            return running.length === 0;
          })()`,
          `Camera controls right transition settled at 768x860 (${label})`,
        );
        const audit = await cdp.evaluate(`(() => {
          const overlay = document.querySelector('[data-testid="mobile-tree-top-overlay"]')?.getBoundingClientRect();
          const drawer = document.querySelector('[data-testid="tree-jump-drawer"]')?.getBoundingClientRect();
          const camera = document.querySelector('[data-testid="tree-camera-controls"]')?.getBoundingClientRect();
          const spec = document.querySelector('[data-testid="tree-spec-bar"]')?.getBoundingClientRect();
          const canvas = document.querySelector('main canvas')?.getBoundingClientRect();
          return {
            clearOfOverlay: Boolean(overlay && drawer) && drawer.top >= overlay.bottom - 1,
            clearOfCamera: Boolean(camera && drawer) && (camera.right <= drawer.left + 1 || camera.top >= drawer.bottom - 1),
            aboveSpecBar: Boolean(spec && drawer) && drawer.bottom <= spec.top + 1,
            overlayBottom: overlay?.bottom, drawerTop: drawer?.top, drawerBottom: drawer?.bottom,
            cameraLeft: camera?.left, cameraRight: camera?.right,
            drawerLeft: drawer?.left, drawerRight: drawer?.right, drawerWidth: drawer?.width,
            canvasRight: canvas?.right, innerWidth, specTop: spec?.top,
          };
        })()`);
        if (!audit.clearOfOverlay || !audit.clearOfCamera || !audit.aboveSpecBar) {
          issues.push(`768x860 (${label}) open drawer overlaps compact overlay, camera, or spec bar: ${JSON.stringify(audit)}`);
        }
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="tree-jump-drawer"] button')`, `Close Keystones drawer at 768x860 (${label})`);
        await waitForBrowser(cdp, `!(${control('tree-jump-drawer')})`, `Keystones drawer closed at 768x860 (${label})`);
        return audit;
      };
      evidence.narrow768OpenDrawer = await verifyOpenKeystonesAt768('ordinary');

      // Switch to PoE 2 1.0 Duelist / Master at Arms: multi-choice ascendancy options are now picked in-place on
      // the node itself (no top-left toolbar strip), and the Keystones drawer must clear overlay/camera/spec bar at 768x860.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      await waitForBrowser(cdp, `innerWidth === ${viewport.width}`, 'Desktop before selecting Master at Arms');
      await click('topbar-class-select', 'Open class selector for Master at Arms');
      await waitForBrowser(cdp, `Boolean(${control('topbar-class-select-option-Duelist')})`, 'Duelist class option');
      await click('topbar-class-select-option-Duelist', 'Select Duelist (Master at Arms)');
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build?.ascendancyId === 'Master at Arms'`, 'Master at Arms selected');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 768, height: 860, deviceScaleFactor: 1, mobile: false });
      await waitForBrowser(
        cdp,
        `innerWidth === 768 && !document.querySelector('[data-testid="poe2-warband-choice"]')`,
        'Master at Arms uses in-place node picker without toolbar strip at 768x860',
      );
      evidence.narrow768WarbandOpenDrawer = await verifyOpenKeystonesAt768('master-at-arms');

      // Breakpoint-crossing Focus Mode touch exit: enter Focus at desktop, resize below md (390x844),
      // exit via visible touch button, and confirm header/nav restore cleanly.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      await waitForBrowser(cdp, `innerWidth === ${viewport.width}`, 'Desktop before breakpoint focus test');
      await click('tree-focus-mode-btn', 'Enter Focus before shrinking below md');
      await checkFocus('Focus active before breakpoint shrink');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await waitForBrowser(cdp, `innerWidth === 390 && Boolean(${control('tree-exit-focus-btn')})`, 'Mobile touch exit visible after breakpoint shrink');
      await click('tree-exit-focus-btn', 'Touch exit Focus Mode at 390px');
      await waitForBrowser(cdp, `!(${control('tree-exit-focus-btn')}) && Boolean(${visible('header')}) && Boolean(${visible('nav')})`, 'Chrome restored after mobile touch focus exit');
      evidence.breakpointFocusExit = true;
    } finally {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      await waitForBrowser(cdp, `innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`, 'Restored desktop viewport');
    }
    for (const locale of ['en', 'zh-TW']) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${locale}` });
      await ready('poe2', locale);
      evidence[locale] = await checkDesktop(`PoE 2 ${locale} 1440x860`);
      await checkTools('poe2', locale);
    }
    if (gameFilter === 'all') {
      await switchGame('poe1', 'zh-TW');
      evidence.poe1 = await checkDesktop('PoE 1 zh-TW 1440x860');
      evidence.poe1Tools = await checkTools('poe1', 'zh-TW');
    }
    return evidence;
  });
}

async function verifyTopbarAndSearchPolish(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    const checkWidths = viewport.mobile
      ? [{ width: 390, height: 844 }]
      : [
          { width: 1280, height: 800 },
          { width: 1440, height: 860 },
          { width: 1536, height: 900 },
          { width: 1680, height: 900 },
        ];
    const checked = [];

    for (const dim of checkWidths) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: dim.width,
        height: dim.height,
        deviceScaleFactor: viewport.mobile ? 2 : 1,
        mobile: viewport.mobile,
      });

      for (const locale of ['zh-CN', 'zh-TW', 'en']) {
        await navigateToSample(cdp, locale, gameFilter);
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('canvas')) && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_STATE__?.().calcReady === true`,
          `Loaded ${locale} at ${dim.width}x${dim.height}`,
        );

        for (const game of gamesForFilter(gameFilter)) {
          const currentGame = await cdp.evaluate(`window.__WEBPOB_STATE__?.().build?.game`);
          if (currentGame !== game) {
            if (viewport.mobile) {
              const mobileMenuBtn = `Array.from(document.querySelectorAll('header button[aria-expanded]')).find(b => b.getClientRects().length && /菜单|菜單|選單|menu/i.test(b.getAttribute('aria-label') || ''))`;
              await cdpClick(cdp, viewport, mobileMenuBtn, 'Open mobile menu to switch game');
              const gameBtn = `Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '${game === 'poe2' ? 'PoE 2' : 'PoE 1'}')`;
              await cdpClick(cdp, viewport, gameBtn, `Switch to ${game}`);
              await cdpClick(cdp, viewport, mobileMenuBtn, 'Close mobile menu');
            } else {
              const gameBtn = `Array.from(document.querySelectorAll('header button')).find(b => b.textContent?.trim() === '${game === 'poe2' ? 'PoE 2' : 'PoE 1'}')`;
              await cdpClick(cdp, viewport, gameBtn, `Switch to ${game}`);
            }
            await waitForBrowser(
              cdp,
              `window.__WEBPOB_STATE__?.().build?.game === '${game}' && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_STATE__?.().calcReady === true`,
              `Switched to ${game} (${locale} ${dim.width}px)`,
            );
          }

          const classTargets = game === 'poe1' ? ['Ranger', 'Templar'] : ['Sorceress', 'Druid'];
          const dimViewport = { ...viewport, width: dim.width, height: dim.height };
          if (!viewport.mobile && locale === 'zh-CN' && dim.width === 1440 && game === 'poe1') {
            // 1) Verify clicking the clickable prefix label ("职业") opens the popover and Escape dismisses it with focus kept on trigger
            await cdpClick(
              cdp,
              dimViewport,
              `(() => { const btn = document.querySelector('[data-testid="topbar-class-select"]'); return btn?.id ? Array.from(document.querySelectorAll('label')).find(l => l.htmlFor === btn.id) : null; })()`,
              'Click class prefix label to open popover',
            );
            await waitForBrowser(
              cdp,
              `Boolean(document.querySelector('[data-testid="topbar-class-select-menu"]'))`,
              'Topbar class menu opened via prefix label',
            );
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await waitForBrowser(
              cdp,
              `!document.querySelector('[data-testid="topbar-class-select-menu"]') && document.activeElement?.getAttribute('data-testid') === 'topbar-class-select'`,
              'Topbar class menu closed via Escape with focus restored',
            );

            // 2) Verify Command Palette focus isolation: open Class -> ArrowDown -> Ctrl+K -> type Space in palette input must NOT commit class or steal focus
            const beforeClass = await cdp.evaluate(`document.querySelector('[data-testid="topbar-class-select"]')?.getAttribute('data-value') || ''`);
            await cdpClick(
              cdp,
              dimViewport,
              `document.querySelector('[data-testid="topbar-class-select"]')`,
              'Open class popover before Ctrl+K focus check',
            );
            await waitForBrowser(
              cdp,
              `Boolean(document.querySelector('[data-testid="topbar-class-select-menu"]'))`,
              'Class menu open before ArrowDown + Ctrl+K',
            );
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 2, windowsVirtualKeyCode: 75 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 2, windowsVirtualKeyCode: 75 });
            await waitForBrowser(
              cdp,
              `!document.querySelector('[data-testid="topbar-class-select-menu"]') && document.activeElement?.tagName === 'INPUT' && (document.activeElement.getAttribute('placeholder') || '').includes('输入命令')`,
              'Ctrl+K dismissed class popover and focused command palette input',
            );
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', unmodifiedText: ' ', windowsVirtualKeyCode: 32 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
            await sleep(50);
            const paletteCheck = await cdp.evaluate(`(() => {
              const cls = document.querySelector('[data-testid="topbar-class-select"]')?.getAttribute('data-value') || '';
              const activeTag = document.activeElement?.tagName || '';
              const activeVal = activeTag === 'INPUT' ? document.activeElement.value : '';
              return { cls, activeTag, activeVal };
            })()`);
            if (paletteCheck.cls !== beforeClass || paletteCheck.activeTag !== 'INPUT' || !paletteCheck.activeVal.includes(' ')) {
              issues.push(`Command Palette focus isolation failed: before=${beforeClass}, got=${JSON.stringify(paletteCheck)}`);
            }
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await waitForBrowser(
              cdp,
              `!Array.from(document.querySelectorAll('input')).some(i => (i.getAttribute('placeholder') || '').includes('输入命令'))`,
              'Closed Command Palette after focus check',
            );

            // 3) Verify mixed pointer -> keyboard flow: click an option, confirm focus stays on combobox (not body), then ArrowDown reopens menu
            const pickTarget = beforeClass === 'Ranger' ? 'Templar' : 'Ranger';
            await cdpClick(
              cdp,
              dimViewport,
              `document.querySelector('[data-testid="topbar-class-select"]')`,
              'Open class popover for mixed pointer-keyboard check',
            );
            await waitForBrowser(
              cdp,
              `Boolean(document.querySelector('[data-testid="topbar-class-select-menu"]'))`,
              'Class menu open for pointer pick',
            );
            const optionTabIndex = await cdp.evaluate(`document.querySelector('[data-testid="topbar-class-select-option-${pickTarget}"]')?.getAttribute('tabindex')`);
            if (optionTabIndex !== '-1') {
              issues.push(`Expected option tabindex="-1", got ${JSON.stringify(optionTabIndex)}`);
            }
            await cdpClick(
              cdp,
              dimViewport,
              `document.querySelector('[data-testid="topbar-class-select-option-${pickTarget}"]')`,
              `Pointer-pick class ${pickTarget}`,
            );
            await waitForBrowser(
              cdp,
              `!document.querySelector('[data-testid="topbar-class-select-menu"]') && document.querySelector('[data-testid="topbar-class-select"]')?.getAttribute('data-value') === '${pickTarget}' && document.activeElement?.getAttribute('data-testid') === 'topbar-class-select'`,
              'Pointer commit preserved combobox trigger focus',
            );
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
            await waitForBrowser(
              cdp,
              `Boolean(document.querySelector('[data-testid="topbar-class-select-menu"]'))`,
              'ArrowDown immediately reopened combobox after pointer selection',
            );
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await waitForBrowser(
              cdp,
              `!document.querySelector('[data-testid="topbar-class-select-menu"]')`,
              'Dismissed reopened class menu via Escape',
            );
          }
          for (const targetClass of (viewport.mobile ? [classTargets[0]] : classTargets)) {
            if (!viewport.mobile) {
              await cdpClick(
                cdp,
                dimViewport,
                `document.querySelector('[data-testid="topbar-class-select"]')`,
                `Open topbar class popover (${game} ${locale} ${dim.width}px)`,
              );
              await waitForBrowser(
                cdp,
                `Boolean(document.querySelector('[data-testid="topbar-class-select-menu"]'))`,
                `Topbar class menu open (${game} ${locale} ${dim.width}px)`,
              );
              const popoverAudit = await cdp.evaluate(`(() => {
                const menu = document.querySelector('[data-testid="topbar-class-select-menu"]');
                const opts = menu ? menu.querySelectorAll('[role="option"]').length : 0;
                const mr = menu ? menu.getBoundingClientRect() : null;
                const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > window.innerWidth;
                const outOfViewport = mr ? (mr.left < -1 || mr.right > window.innerWidth + 1 || mr.bottom > window.innerHeight + 1) : true;
                return { opts, overflow, outOfViewport };
              })()`);
              if (popoverAudit.opts < 6 || popoverAudit.overflow || popoverAudit.outOfViewport) {
                issues.push(`TopBar class popover invalid at ${dim.width}x${dim.height} (${game} ${locale} ${targetClass}): ${JSON.stringify(popoverAudit)}`);
              }
              await cdpClick(
                cdp,
                dimViewport,
                `document.querySelector('[data-testid="topbar-class-select-option-${targetClass}"]')`,
                `Select class ${targetClass} (${game} ${locale} ${dim.width}px)`,
              );
              await waitForBrowser(
                cdp,
                `!document.querySelector('[data-testid="topbar-class-select-menu"]') && document.querySelector('[data-testid="topbar-class-select"]')?.getAttribute('data-value') === '${targetClass}'`,
                `Class switched to ${targetClass} (${game} ${locale} ${dim.width}px)`,
              );
              await sleep(60);
            }

            const audit = await cdp.evaluate(`(() => {
              const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth || document.body.scrollWidth > window.innerWidth;
              const canvas = document.createElement('canvas');
              const ctx = canvas.getContext('2d');
              const measure = (text, el) => {
                if (!ctx || !el) return 0;
                const cs = window.getComputedStyle(el);
                ctx.font = cs.font || (cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily);
                return ctx.measureText(text).width;
              };
              const isMobile = ${viewport.mobile ? 'true' : 'false'};
              const searchInput = document.querySelector(isMobile ? '[data-testid="mobile-tree-search-input"]' : '[data-testid="tree-search-input"]');
              let placeholderClipped = false;
              let placeholderInfo = null;
              if (searchInput) {
                const cs = window.getComputedStyle(searchInput);
                const availW = searchInput.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
                const textW = measure(searchInput.placeholder || '', searchInput);
                placeholderClipped = textW > availW + 2;
                placeholderInfo = { text: searchInput.placeholder, textW: Math.round(textW), availW: Math.round(availW) };
              }
              let classClipped = false;
              let classInfo = null;
              if (!isMobile) {
                const header = document.querySelector('header');
                const meta = document.querySelector('[data-testid="topbar-build-meta"]');
                const sel = document.querySelector('[data-testid="topbar-class-select"]');
                if (header && meta && sel) {
                  const hr = header.getBoundingClientRect();
                  const mr = meta.getBoundingClientRect();
                  const sr = sel.getBoundingClientRect();
                  const selectedText = sel.textContent?.trim() || '';
                  const textW = measure(selectedText, sel);
                  const outsideMeta = sr.right > mr.right + 1 || sr.left < mr.left - 1;
                  const outsideHeader = sr.right > hr.right + 1;
                  const textTooWide = textW + 20 > sr.width;
                  const metaOverflow = meta.scrollWidth > meta.clientWidth + 1;
                  classClipped = outsideMeta || outsideHeader || textTooWide || metaOverflow;
                  classInfo = { selectedText, textW: Math.round(textW), selectW: Math.round(sr.width), metaScrollW: meta.scrollWidth, metaClientW: meta.clientWidth, outsideMeta, outsideHeader, textTooWide, metaOverflow };
                }
              }
              return { overflow, placeholderClipped, placeholderInfo, classClipped, classInfo };
            })()`);

            checked.push({ width: dim.width, locale, game, targetClass, ...audit });
            if (audit.overflow) {
              issues.push(`Horizontal overflow at ${dim.width}x${dim.height} (${game} ${locale} ${targetClass})`);
            }
            if (audit.classClipped) {
              issues.push(`TopBar class select clipped at ${dim.width}x${dim.height} (${game} ${locale} ${targetClass}): ${JSON.stringify(audit.classInfo)}`);
            }
            if (audit.placeholderClipped) {
              issues.push(`Tree search placeholder clipped at ${dim.width}x${dim.height} (${game} ${locale} ${targetClass}): ${JSON.stringify(audit.placeholderInfo)}`);
            }
          }
        }
      }
    }
    return { checkedCount: checked.length };
  });
}

async function verifyPoe1NestedClusterWalkthrough(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const nestedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec title="Nested Cluster 3-Tier" classId="3" ascendClassId="1" treeVersion="3_30" nodes="54447,26725,32763,6910,33753,18436,65824,65826,65828,65829,65830,65832,65834,65835,65808,65811,65814,65817,65792,65796">
      <Sockets>
        <Socket nodeId="26725" itemId="2"/>
        <Socket nodeId="32763" itemId="3"/>
        <Socket nodeId="6910" itemId="4"/>
        <Socket nodeId="33753" itemId="5"/>
        <Socket nodeId="18436" itemId="6"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemLevel="20" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" slot="Weapon 1" mainActiveSkill="1">
        <Gem nameSpec="Arc" skillId="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Bane
Prophecy Wand
Quality: 20
Implicits: 1
40% increased Spell Damage
75% increased Spell Damage
20% increased Cast Speed
    </Item>
    <Item id="2">
Rarity: RARE
Mind Spark
Cobalt Jewel
Implicits: 0
+12% to all Elemental Resistances
14% increased Spell Damage
    </Item>
    <Item id="3">
Rarity: RARE
Tempest Loop
Large Cluster Jewel
Cluster Jewel Skill: affliction_lightning_damage
Cluster Jewel Node Count: 8
Implicits: 3
{tags:elemental}{crafted}Adds 8 Passive Skills
{crafted}2 Added Passive Skills are Jewel Sockets
{crafted}Added Small Passive Skills grant: 12% increased Lightning Damage
1 Added Passive Skill is Prismatic Heart
1 Added Passive Skill is Widespread Destruction
    </Item>
    <Item id="4">
Rarity: RARE
Focus Core
Medium Cluster Jewel
Cluster Jewel Skill: affliction_area_damage
Cluster Jewel Node Count: 4
Implicits: 3
{crafted}Adds 4 Passive Skills
{crafted}1 Added Passive Skill is a Jewel Socket
{crafted}Added Small Passive Skills grant: 10% increased Area Damage
1 Added Passive Skill is Magnifier
    </Item>
    <Item id="5">
Rarity: RARE
Soul Glimmer
Cobalt Jewel
Implicits: 0
{fractured}7% increased maximum Life
{tags:caster}{crafted}10% increased Cast Speed
+15% to Fire and Cold Resistances
    </Item>
    <Item id="6">
Rarity: RARE
Vitality Seed
Small Cluster Jewel
Cluster Jewel Skill: affliction_maximum_life
Cluster Jewel Node Count: 2
Implicits: 2
{crafted}Adds 2 Passive Skills
{crafted}Added Small Passive Skills grant: 4% increased maximum Life
1 Added Passive Skill is Fettle
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Jewel 26725" itemId="2"/>
      <Slot name="Jewel 32763" itemId="3"/>
      <Slot name="Jewel 6910" itemId="4"/>
      <Slot name="Jewel 33753" itemId="5"/>
      <Slot name="Jewel 18436" itemId="6"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1"/>
  </Config>
</PathOfBuilding>`;

    const pobCode = deflateSync(Buffer.from(nestedXml, 'utf8')).toString('base64url');

    // Step 1: Import 3-tier nested Cluster Jewel build
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${pobCode}` });
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('canvas')) && window.__WEBPOB_STATE__?.().build?.game === 'poe1' && !window.__WEBPOB_STATE__?.().dataLoading && window.__WEBPOB_STATE__?.().calcReady === true && (window.__WEBPOB_CLUSTER_METRICS__?.subgraphCount ?? 0) === 3`,
      '3-tier nested Cluster Jewel build hydrated on PassiveTreeCanvas',
    );

    const baselineCalc = await settledCalcSnapshot(cdp);
    if (!(baselineCalc.totalDps > 0 && baselineCalc.life > 0)) {
      issues.push(`Expected positive baseline DPS & Life, got dps=${baselineCalc.totalDps}, life=${baselineCalc.life}`);
    }

    // Step 2: Verify Canvas geometry & child socket occupancy invariants
    const cm = await cdp.evaluate(`window.__WEBPOB_CLUSTER_METRICS__`);
    if (!cm || !cm.invariantsOk) {
      issues.push(`Cluster Canvas invariants failed on 3-tier build: ${JSON.stringify(cm)}`);
    } else {
      if (cm.bySize.Large !== 1 || cm.bySize.Medium !== 1 || cm.bySize.Small !== 1) {
        issues.push(`Expected 1 Large / 1 Medium / 1 Small subgraph, got ${JSON.stringify(cm.bySize)}`);
      }
      if (
        cm.orbitRadiiBySize.Large[0] !== 335 ||
        cm.orbitRadiiBySize.Medium[0] !== 162 ||
        cm.orbitRadiiBySize.Small[0] !== 82
      ) {
        issues.push(`Expected official PoB 1 orbitRadii [335, 162, 82], got ${JSON.stringify(cm.orbitRadiiBySize)}`);
      }
      for (const childId of [6910, 33753, 18436]) {
        if (!cm.occupiedSynthesizedSocketIds.includes(childId)) {
          issues.push(`Expected child socket #${childId} to be marked occupied on Canvas, got [${cm.occupiedSynthesizedSocketIds.join(', ')}]`);
        }
      }
    }
    await inspectFunctionalTab(cdp, `nested cluster step 2 tree ${viewport.name}`, issues);

    // Step 3: Switch to ItemsTab & verify all 5 jewels are visible with 0 tag leaks
    await cdpClick(cdp, viewport, navButton('装备'), 'Switch to ItemsTab');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="items-jewel-sockets-section"]')) && document.querySelectorAll('[data-testid^="jewel-socket-row-"]').length === 5`,
      '5 jewel socket rows rendered in ItemsTab',
    );
    for (const sockId of [26725, 32763, 6910, 33753, 18436]) {
      const exists = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="jewel-socket-row-${sockId}"]'))`);
      if (!exists) issues.push(`Missing jewel-socket-row-${sockId} in ItemsTab`);
    }
    await inspectFunctionalTab(cdp, `nested cluster step 3 items ${viewport.name}`, issues);

    // Step 4: Inspect child jewel #33753 & open Compare/Edit modal without horizontal clipping
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-row-33753"]')`, 'Select child jewel #33753');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="active-jewel-compare-btn"]'))`,
      'Active jewel inspector rendered',
    );
    const inspectorText = await cdp.evaluate(`document.body.innerText || ''`);
    if (!inspectorText.includes('Soul Glimmer') || !inspectorText.includes('施法速度')) {
      issues.push('Expected child jewel #33753 inspector to display Soul Glimmer and localized Chinese Cast Speed stat');
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="active-jewel-compare-btn"]')`, 'Open Compare/Edit modal for #33753');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="item-compare-modal"]'))`, 'ItemCompareModal open for #33753');
    const modalRect = await cdp.evaluate(`(() => {
      const el = document.querySelector('[data-testid="item-compare-modal"]');
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    })()`);
    if (modalRect.left < -1 || modalRect.right > viewport.width + 1) {
      issues.push(`ItemCompareModal clipped horizontally on ${viewport.name}: left=${modalRect.left}, right=${modalRect.right}, vw=${viewport.width}`);
    }
    await inspectFunctionalTab(cdp, `nested cluster step 4 modal ${viewport.name}`, issues);
    await cdpClick(
      cdp,
      viewport,
      `Array.from(document.querySelectorAll('[data-testid="item-compare-modal"] button')).find(b => /取消|Cancel/.test(b.textContent || ''))`,
      'Close ItemCompareModal',
    );
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="item-compare-modal"]')`, 'ItemCompareModal closed');

    // Step 5: Lossless PoB export & round-trip preservation of size=0 Small socket #18436 and all 5 jewels
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Switch to ImportExportTab');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('main textarea[readonly]')?.value?.trim())`,
      'Exported PoB share code ready',
    );
    const exportedCode = await cdp.evaluate(`document.querySelector('main textarea[readonly]').value.trim()`);
    const exportedXml = inflateSync(
      Buffer.from(exportedCode.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
    ).toString('utf8');
    if (!/\bnodes="[^"]*\b18436\b/.test(exportedXml) || !/\bnodes="[^"]*\b65796\b/.test(exportedXml)) {
      issues.push('Exported PoB XML lost nested Small expansion socket #18436 or synthetic node #65796');
    }
    for (const sockId of [26725, 32763, 6910, 33753, 18436]) {
      if (!new RegExp(`Socket[^>]*nodeId="${sockId}"`).test(exportedXml)) {
        issues.push(`Exported PoB XML lost <Socket nodeId="${sockId}"> binding`);
      }
    }
    await inspectFunctionalTab(cdp, `nested cluster step 5 export ${viewport.name}`, issues);

    // Bonus safety check: Pasting a jewel in ItemsTab routes to jewel socket & NEVER overwrites Weapon 1
    await cdpClick(cdp, viewport, navButton('装备'), 'Return to ItemsTab for paste safety check');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="jewel-socket-row-33753"]'))`, 'ItemsTab ready');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-row-33753"]')`, 'Select #33753 before paste');
    const weaponBefore = await cdp.evaluate(`JSON.parse(localStorage.getItem('webpob_state_v1')).build.equipped['Weapon 1']`);
    const jewelPasteText = [
      'Rarity: RARE',
      'Arcane Tear',
      'Cobalt Jewel',
      '--------',
      '+40 to maximum Life',
      '16% increased Lightning Damage',
    ].join('\n');
    await fillControl(cdp, `document.querySelector('main textarea')`, jewelPasteText);
    await cdpClick(
      cdp,
      viewport,
      `Array.from(document.querySelectorAll('main button')).find(b => /解析并穿戴|Parse & Equip/.test(b.textContent || ''))`,
      'Parse & Equip pasted Cobalt Jewel',
    );
    await waitForBrowser(cdp, `window.__WEBPOB_STATE__().calcReady`, 'Calc settled after jewel paste');
    const afterPaste = await cdp.evaluate(`(() => {
      const b = JSON.parse(localStorage.getItem('webpob_state_v1')).build;
      const wId = b.equipped['Weapon 1'];
      const jId = b.tree.socketedJewels['33753'];
      return {
        weaponId: wId,
        weaponBase: b.items[wId]?.baseName || '',
        socket33753Name: b.items[jId]?.name || '',
      };
    })()`);
    if (afterPaste.weaponId !== weaponBefore || afterPaste.weaponBase !== 'Prophecy Wand') {
      issues.push(`Jewel paste overwrote Weapon 1: before=${weaponBefore}, after=${JSON.stringify(afterPaste)}`);
    }
    if (afterPaste.socket33753Name !== 'Arcane Tear') {
      issues.push(`Expected pasted jewel to equip into selected child socket #33753, got "${afterPaste.socket33753Name}"`);
    }

    return {
      bySize: cm?.bySize,
      radii: cm?.orbitRadiiBySize,
      occupiedSockets: cm?.occupiedSynthesizedSocketIds,
    };
  });
}

async function verifyHeroicTragedyJourney(cdp, viewport, issues) {
  const htXml = [
    '<PathOfBuilding2>',
    '  <Build level="90" className="Witch" ascendClassName="Blood Mage" ascendancyName="Blood Mage" buildName="PoE 2 Heroic Tragedy Conquered Notables E2E" activeWeaponSet="1"/>',
    '  <Tree activeSpec="1">',
    '    <Spec title="Heroic Tragedy 38615" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="2" ascendancyInternalId="Witch2" nodes="54447,59822,4739,22419,18407,47555,53697,3041,59795,10156,6744,49357,32194,28002,49938,30494,11741,39131,55596,45569,2672,28267,38615,47931,33722,55450,50118,21784,9324,30334,56214,43939,53329,64724,11525,53030,41701,11027,59433,21568,41105,38835,4091,54288,35966,11248,35831,27068,25503,904,28578,27388,4140,4725,49593,34493,17229,54964,23078,49694,28580,7527,45880,15801,57089,53893,51807,55635,52440,16820">',
    '      <Sockets/>',
    '    </Spec>',
    '  </Tree>',
    '  <Items activeItemSet="1"><ItemSet id="1"/></Items>',
    '  <Skills/><Config/><Notes/>',
    '</PathOfBuilding2>',
  ].join('\n');
  const htCode = deflateSync(htXml).toString('base64url');
  const byId = id => visible(`[data-testid="${id}"]`);
  const ready = `(() => {
    const s = window.__WEBPOB_STATE__?.();
    return s?.locale === 'zh-CN' && s.calcReady === true && !s.dataLoading &&
      s.build.game === 'poe2' && s.build.classId === 'Witch' && s.build.ascendancyId === 'Blood Mage' &&
      s.build.allocatedNodeIds.includes(38615) && s.build.allocatedNodeIds.includes(16820) &&
      window.__WEBPOB_TREE_METRICS__?.getVisibleNodeInfo(16820)?.zh === '勇者之心';
  })()`;
  const annotated = `(window.__WEBPOB_TREE_METRICS__?.timelessAnnotatedCount ?? 0) >= 18`;
  const checkWidth = async (step, locator = 'document.documentElement') => {
    const widths = await cdp.evaluate(`[document.documentElement, ${locator}].map(el => [el.scrollWidth, el.clientWidth])`);
    if (widths.some(([scroll, client]) => scroll > client)) {
      throw new Error(`${step} horizontal overflow (scroll/client): ${JSON.stringify(widths)}`);
    }
  };
  // The public snapshot currently flattens selected stats. SidebarStats renders
  // the worker's defence.int directly, including in the mobile stats drawer.
  const readInt = async step => {
    if (viewport.mobile) await cdpClick(cdp, viewport, byId('mobile-stats'), 'Open build stats');
    const value = await waitForBrowser(cdp, `(() => {
      const state = window.__WEBPOB_STATE__();
      const label = Array.from(document.querySelectorAll('aside.pob-sidebar div'))
        .find(el => el.getClientRects().length && el.textContent === '智慧');
      const int = state.calc.defence?.int ?? Number(label?.nextElementSibling?.textContent);
      return state.calcReady && Number.isInteger(int) && int;
    })()`, step + ' worker Intelligence');
    if (viewport.mobile) await cdpClick(cdp, viewport, byId('mobile-stats-close'), 'Close build stats');
    return value;
  };

  await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
  await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN&case=empty-socket#pob=${htCode}` });
  await waitForBrowser(cdp, ready, 'PoE 2 1_0 Blood Mage with allocated socket and notable');
  if (!await cdp.evaluate(`window.__WEBPOB_STATE__().build.itemCount === 0 &&
    !window.__WEBPOB_STATE__().build.socketedJewels[38615] &&
    (window.__WEBPOB_TREE_METRICS__.timelessAnnotatedCount ?? 0) === 0`)) {
    throw new Error('Expected an empty socket and no Timeless annotations before crafting');
  }
  const baselineInt = await readInt('Clean build');
  const expectedInt = baselineInt + 15;

  await openTreeToolButton(cdp, viewport, 'open-poe2-jewel-workshop-btn', 'Open PoE 2 Jewel Workshop');
  const workshop = byId('poe2-jewel-workshop-modal');
  const select = async (selector, value) => {
    const locator = visible(`[data-testid="poe2-jewel-workshop-modal"] ${selector}`);
    await waitForBrowser(cdp, `Boolean(${locator})`, 'Workshop selector for ' + value);
    await cdp.evaluate(`(() => {
      const el = ${locator};
      el.value = ${JSON.stringify(value)};
      if (!el.value) throw new Error('Missing workshop option: ' + ${JSON.stringify(value)});
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };
  await select('[data-testid="poe2-workshop-socket"]', '38615');
  await select('[data-testid="poe2-workshop-kind"]', 'Heroic Tragedy');
  await select('select:has(option[value="Medved"])', 'Medved');
  await fillControl(cdp, `(${workshop}).querySelector('input[type="number"]')`, '100');
  const equip = byId('poe2-workshop-equip');
  const solvedPreview = byId('poe2-workshop-solved-notables');
  await waitForBrowser(cdp, `(${solvedPreview})?.innerText.includes('自然精力')`, 'Workshop auto-solves Natural Energies before equipping');
  await checkWidth('Live conquered preview', solvedPreview);
  await waitForBrowser(cdp, `(${equip})?.disabled === false`, 'Heroic Tragedy worker preview');
  await checkWidth('Workshop', workshop);
  await cdpClick(cdp, viewport, equip, 'Craft and equip Heroic Tragedy');
  await waitForBrowser(cdp, `!(${workshop}) && ${ready} && ${annotated} &&
    window.__WEBPOB_STATE__().build.socketedJewels[38615]?.startsWith('poe2-workshop-')`,
    'Workshop jewel active in socket 38615');
  await checkWidth('Equipped tree');
  if (await readInt('Before Apply') !== baselineInt) throw new Error('Auto-solved Heroic Tragedy changed Intelligence before Apply');

  const detail = byId(viewport.mobile ? 'mobile-node-detail-card' : 'tree-node-tooltip');
  const pending = '[data-testid="timeless-conquered-pending-badge"]';
  const manualBadge = '[data-testid="timeless-manual-override-badge"]';
  const sectionId = viewport.mobile ? 'mobile-timeless-tooltip-section' : 'timeless-tooltip-section';
  const dismissDetail = async () => {
    if (viewport.mobile) {
      if (await cdp.evaluate(`Boolean(${detail})`)) {
        await cdpClick(cdp, viewport, `(${detail}).querySelector('[aria-label="关闭节点详情"]')`, 'Dismiss node card');
      }
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    }
    await waitForBrowser(cdp, `!(${detail})`, 'Previous node details dismissed');
  };
  const inspectNotable = async () => {
    await dismissDetail();
    await cdp.evaluate('window.__WEBPOB_TREE_METRICS__.centerOnNode(16820)');
    const pos = await waitForBrowser(cdp, `(() => {
      const p = window.__WEBPOB_TREE_METRICS__.getNodeClientPos(16820);
      return p && document.elementFromPoint(p.x, p.y) instanceof HTMLCanvasElement && p;
    })()`, 'Notable 16820 on canvas');
    if (viewport.mobile) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...pos, id: 4 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
    }
    await waitForBrowser(cdp, `(${detail})?.innerText.includes('勇者之心')`, 'Node 16820 details');
    return pos;
  };
  const replacementDetails = () => cdp.evaluate(`(() => {
    const card = ${detail};
    const section = card.querySelector('[data-testid="${sectionId}"]');
    const stats = section?.firstElementChild?.innerText ?? '';
    const original = [...(section?.querySelectorAll('.line-through') ?? [])]
      .filter(el => getComputedStyle(el).textDecorationLine.includes('line-through')).map(el => el.innerText);
    return {
      text: card.innerText, stats, original,
      pending: Boolean(card.querySelector('${pending}')),
      manual: Boolean(card.querySelector('${manualBadge}')),
    };
  })()`);
  const originalStatsCrossedOut = ({ original }) =>
    ['30%', '15%'].every(value => original.some(line => line.includes(value)));
  const searchForReplacement = async (name, expectedMatches = '1') => {
    // Move off the target first so a no-op search jump cannot pass.
    await cdp.evaluate('window.__WEBPOB_TREE_METRICS__.centerOnNode(38615)');
    const search = byId(viewport.mobile ? 'mobile-tree-search-input' : 'tree-search-input');
    const next = byId('tree-search-next-btn');
    await fillControl(cdp, search, name);
    const matchCount = await waitForBrowser(cdp, `(${search}).parentElement.innerText.trim().match(/\\d+$/)?.[0]`, 'Tree search count for ' + name);
    if (matchCount !== expectedMatches) {
      issues.push(`Expected ${expectedMatches} tree search match(es) for ${name}, got ${matchCount}`);
    } else if (matchCount === '1') {
      await cdpClick(cdp, viewport, next, 'Jump to ' + name);
      await waitForBrowser(cdp, `(() => {
        const p = window.__WEBPOB_TREE_METRICS__.getNodeClientPos(16820);
        const rect = document.querySelector('main canvas').getBoundingClientRect();
        return Math.abs(p.x - rect.left - rect.width / 2) < 1 && Math.abs(p.y - rect.top - rect.height / 2) < 1;
      })()`, 'Search centered on 16820');
    }
    await fillControl(cdp, search, '');
    await waitForBrowser(cdp, `(${search}).value === '' && !(${next})`, 'Tree search cleared');
    return matchCount;
  };

  await inspectNotable();
  const autoBadge = '[data-testid="timeless-auto-solved-badge"]';
  await waitForBrowser(cdp, `(${detail})?.querySelector('${autoBadge}')?.getClientRects().length`, 'Visible auto-solved badge on 16820');
  const autoResult = await replacementDetails();
  if (autoResult.pending || !autoResult.text.includes('自然精力') ||
      !autoResult.stats.includes('能量护盾上限提高 40%') || !/(?:闪电抗性 \+10%|\+10% 闪电抗性)/.test(autoResult.stats) ||
      !originalStatsCrossedOut(autoResult)) {
    throw new Error(`Incorrect auto-solved result on 16820: ${JSON.stringify(autoResult)}`);
  }
  await checkWidth('Auto-solved notable', detail);
  await dismissDetail();
  await searchForReplacement('自然精力');

  const pos = await inspectNotable();
  if (viewport.mobile) {
    await cdpClick(cdp, viewport, `(${detail}).querySelector('[data-testid="open-conquered-notable-picker-btn"]')`, 'Open picker from node card');
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, ...pos, button: 'right', clickCount: 1 });
    }
  }
  const modal = byId('poe2-conquered-notable-modal');
  const nodeSelect = byId('poe2-conquered-node-select');
  await waitForBrowser(cdp, `(${modal}) && (${nodeSelect})?.value === '16820' &&
    (${nodeSelect}).selectedOptions[0].textContent.includes('自然精力')`, 'Conquered picker shows Natural Energies for 16820');
  await fillControl(cdp, byId('poe2-conquered-search-input'), '炽炎之地');
  const option = byId('poe2-conquered-option');
  await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="poe2-conquered-option"]').length === 1 &&
    (${option})?.innerText.includes('炽炎之地')`, 'Filter to Scorched Earth');
  await cdpClick(cdp, viewport, option, 'Select Scorched Earth');
  await cdpClick(cdp, viewport, byId('poe2-conquered-apply-btn'), 'Apply Scorched Earth');
  await waitForBrowser(cdp, `(${nodeSelect}).selectedOptions[0].textContent.includes('炽炎之地')`, 'Scorched Earth assigned');
  await checkWidth('Conquered picker', modal);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await waitForBrowser(cdp, `!document.querySelector('[data-testid="poe2-conquered-notable-modal"]') && ${ready}`, 'Picker closed and recalculated');

  const verifyReplacement = async step => {
    const int = await readInt(step);
    if (int !== expectedInt) throw new Error(`${step} Intelligence: expected ${baselineInt} + 15, got ${int}`);
    await inspectNotable();
    const result = await replacementDetails();
    if (result.pending || !result.manual || !result.text.includes('炽炎之地') || !result.stats.includes('40%') ||
        !result.stats.includes('+15') || /30%|15%/.test(result.stats) ||
        !originalStatsCrossedOut(result)) {
      throw new Error(`${step} incorrect replacement on 16820: ${JSON.stringify(result)}`);
    }
    await checkWidth(step, detail);
    await dismissDetail();
    return int;
  };
  const appliedInt = await verifyReplacement('After Apply');

  // This seed also rolls Scorched Earth on unallocated Mind Eraser (45632).
  await searchForReplacement('炽炎之地', '2');
  const matchCount = await searchForReplacement('/^#16820$\\nScorched Earth\\n炽炎之地$/');

  await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Export workshop build');
  const exportedCode = await waitForBrowser(cdp, `document.querySelector('main textarea[readonly]')?.value.trim()`, 'Live PoB share code');
  const xml = inflateSync(Buffer.from(exportedCode, 'base64url')).toString('utf8');
  if (!xml.includes('Remembrancing 100 songworthy deeds by the line of Medved') || !xml.includes('Heroic Tragedy')) {
    throw new Error('Exported PoB missing Heroic Tragedy with Medved seed 100');
  }
  // Unload before clearing saved drafts. A hash-only navigation can reuse the edited build.
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await waitForBrowser(cdp, `location.href === 'about:blank'`, 'Edited build unloaded');
  await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage,indexeddb' });
  await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${exportedCode}` });
  await waitForBrowser(cdp, `${ready} && ${annotated} && window.__WEBPOB_STATE__().build.socketedJewels[38615]`, 'Reimported Heroic Tragedy');
  const reloadedInt = await verifyReplacement('After PoB reload');
  return { socket: 38615, notable: 16820, applied: '炽炎之地', baselineInt, appliedInt, reloadedInt, matchCount };
}

async function verifyRareTradeAndTimelessTooltip(port, viewport, builds, gameFilter = 'all') {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const gamesToTest = gamesForFilter(gameFilter);
    const evidence = {};

    if (gamesToTest.includes('poe1')) {
      const poe1 =
        builds.find((entry) => entry.id === 'poe1-scion-luminary-static-strike') ??
        builds.find((entry) => entry.id === 'poe1-juggernaut-heavy-strike') ??
        builds.find((entry) => entry.game === 'poe1');
      if (!poe1) {
        issues.push('Missing PoE 1 fixture for rare trade & timeless tooltip check');
        return;
      }

      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${poe1.pobCode.trim()}` });
      await waitForBrowser(
        cdp,
        `window.__WEBPOB_STATE__?.().build.game === 'poe1' && window.__WEBPOB_STATE__?.().calcReady === true && !['sample-poe1-arc', 'sample-poe2-spark'].includes(window.__WEBPOB_STATE__?.().build.id) && !window.__WEBPOB_STATE__?.().dataLoading`,
        'PoE 1 rare trade & timeless fixture load',
      );
      await settledCalcSnapshot(cdp);

      // Part A (PoE 1 zh-CN): Rare Item Affix Trade Search Modal (ItemsTab)
      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('nav button, header button')).find(b => (b.textContent || '').trim() === '装备')`,
        'Switch to 装备 tab',
      );
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="item-trade-search-link"]'))`, 'ItemsTab trade link visible');

      const selectedRare = await cdp.evaluate(`(() => {
        const hasRareLink = () => {
          const link = document.querySelector('[data-testid="item-trade-search-link"]');
          return Boolean(link && /带词缀|帶詞綴/.test(link.textContent || ''));
        };
        if (hasRareLink()) return true;
        const rows = Array.from(document.querySelectorAll('main .pob-panel'));
        for (const row of rows) {
          if (row.querySelector('.text-yellow-200, .text-yellow-300, .text-amber-300, .text-blue-300')) {
            row.click();
            return true;
          }
        }
        return false;
      })()`);
      if (selectedRare) {
        await waitForBrowser(
          cdp,
          `/带词缀|帶詞綴/.test(document.querySelector('[data-testid="item-trade-search-link"]')?.textContent || '')`,
          'PoE 1 rare item selected',
          5_000,
        );
      }
      if (!selectedRare) {
        issues.push('Could not locate a PoE 1 Rare/Magic equipped item slot to test affix trade modal');
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="item-trade-search-link"]')`, 'Open RareItemTradeModal');
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="rare-item-trade-modal"]'))`, 'RareItemTradeModal rendered');

        const modalCheck = await cdp.evaluate(`(() => {
          const modal = document.querySelector('[data-testid="rare-item-trade-modal"]');
          const openBtn = document.querySelector('[data-testid="rare-trade-open-btn"]');
          const matchedRows = document.querySelectorAll('[data-testid="rare-trade-matched-row"]').length;
          const href = openBtn ? openBtn.getAttribute('href') || '' : '';
          let parsed = null;
          try {
            const u = new URL(href);
            parsed = { originPath: u.origin + u.pathname, q: JSON.parse(u.searchParams.get('q') || '{}') };
          } catch {}
          return {
            overflow: modal ? modal.scrollWidth > modal.clientWidth : true,
            pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            matchedRows,
            parsed,
          };
        })()`);

        if (modalCheck.overflow || modalCheck.pageOverflow) {
          issues.push(`PoE 1 RareItemTradeModal horizontal overflow on ${viewport.name}`);
        }
        if (modalCheck.matchedRows < 1) {
          issues.push('PoE 1 RareItemTradeModal expected >= 1 matched affix row');
        }
        if (modalCheck.parsed?.originPath !== 'https://poe.game.qq.com/trade/search') {
          issues.push(`PoE 1 RareItemTradeModal expected Tencent CN URL, got ${modalCheck.parsed?.originPath}`);
        }
        if (modalCheck.parsed?.q?.query?.status?.option !== 'securable') {
          issues.push(`PoE 1 RareItemTradeModal expected status.option=securable, got ${modalCheck.parsed?.q?.query?.status?.option}`);
        }
        const initialFilters = modalCheck.parsed?.q?.query?.stats?.[0]?.filters ?? [];
        if (initialFilters.length < 1) {
          issues.push('PoE 1 RareItemTradeModal expected >= 1 active stat filter in query.stats');
        }

        // Toggle 'none' preset -> filters should drop value.min
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="rare-trade-preset-none"]')`, 'Preset none');
        await sleep(150);
        const noneFilters = await cdp.evaluate(`(() => {
          const href = document.querySelector('[data-testid="rare-trade-open-btn"]')?.getAttribute('href') || '';
          const q = JSON.parse(new URL(href).searchParams.get('q') || '{}');
          return q?.query?.stats?.[0]?.filters || [];
        })()`);
        if (noneFilters.some((f) => f.value && f.value.min !== undefined)) {
          issues.push('PoE 1 RareItemTradeModal preset "none" should omit value.min from filters');
        }

        // Uncheck restrict-base -> switches from query.type to type_filters.category AND UI shows localized label (no raw dot-key!)
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="rare-trade-restrict-base"]')`, 'Toggle restrict base');
        await sleep(150);
        const anyBaseCheck = await cdp.evaluate(`(() => {
          const modal = document.querySelector('[data-testid="rare-item-trade-modal"]');
          const labelText = document.querySelector('[data-testid="rare-trade-restrict-base"]')?.parentElement?.innerText || '';
          const href = document.querySelector('[data-testid="rare-trade-open-btn"]')?.getAttribute('href') || '';
          return {
            q: JSON.parse(new URL(href).searchParams.get('q') || '{}'),
            labelText,
            modalText: modal ? modal.innerText : '',
          };
        })()`);
        if (anyBaseCheck.q?.query?.type) {
          issues.push(`Unchecking restrict-base should omit query.type, got "${anyBaseCheck.q.query.type}"`);
        }
        if (!anyBaseCheck.q?.query?.filters?.type_filters?.filters?.category?.option) {
          issues.push('Unchecking restrict-base should emit type_filters.category.option');
        }
        if (/\b(?:armour|accessory|weapon|jewel|flask)\.[a-z_]+\b/i.test(anyBaseCheck.labelText)) {
          issues.push(`Raw Trade category key leaked into zh-CN UI: "${anyBaseCheck.labelText}"`);
        }

        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
        await sleep(200);
        evidence.poe1Trade = { matchedRows: modalCheck.matchedRows, labelText: anyBaseCheck.labelText };
      }

      // Part B (PoE 1): Real pointer hover (Desktop) / real touch tap (Mobile) on Timeless-affected passive node + Mobile Tattoo override tap
      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('nav button, header button')).find(b => (b.textContent || '').trim() === '天赋树')`,
        'Switch to 天赋树 tab',
      );
      await waitForBrowser(cdp, `Boolean(window.__WEBPOB_TREE_METRICS__)`, 'PassiveTreeCanvas metrics ready');
      await waitForBrowser(cdp, `(window.__WEBPOB_TREE_METRICS__?.timelessAnnotatedCount ?? 0) > 0`, 'PoE 1 Timeless annotations ready', 30_000);

      // Pan to an annotated node and use real mouseMoved (desktop) or real touch tap (mobile)
      const targetNodeId = await cdp.evaluate(`(() => {
        const m = window.__WEBPOB_TREE_METRICS__;
        if (!m || !m.sampleTimelessNodeId) return null;
        m.centerOnNode?.(m.sampleTimelessNodeId);
        return m.sampleTimelessNodeId;
      })()`);
      await sleep(300);

      const pos = await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.getNodeClientPos?.(${targetNodeId})`);
      if (!targetNodeId || !pos) {
        issues.push('Could not resolve client coordinates for Timeless-affected node');
      } else if (!viewport.mobile) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tree-node-tooltip"]'))`, 'Desktop real hover tooltip visible', 10_000);
        const desktopCheck = await cdp.evaluate(`(() => {
          const tip = document.querySelector('[data-testid="tree-node-tooltip"]');
          const sec = document.querySelector('[data-testid="timeless-tooltip-section"]');
          const canvas = document.querySelector('canvas');
          const tipRect = tip?.getBoundingClientRect();
          const canvasRect = canvas?.getBoundingClientRect();
          return {
            hasSection: Boolean(sec),
            text: tip ? tip.innerText : '',
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            clippedBottom: Boolean(tipRect && canvasRect && tipRect.bottom > canvasRect.bottom + 2),
            clippedRight: Boolean(tipRect && canvasRect && tipRect.right > canvasRect.right + 2),
          };
        })()`);
        if (!desktopCheck.hasSection || !/永恒珠宝(替换|附加效果)/.test(desktopCheck.text)) {
          issues.push(`Desktop real hover Timeless tooltip missing Chinese section: "${desktopCheck.text.slice(0, 140)}"`);
        }
        if (!HAS_CJK_RE.test(desktopCheck.text)) {
          issues.push('Desktop Timeless tooltip missing Chinese text');
        }
        if (desktopCheck.overflow || desktopCheck.clippedBottom || desktopCheck.clippedRight) {
          issues.push(`Desktop Timeless tooltip clipped/overflowed: ${JSON.stringify({ overflow: desktopCheck.overflow, clippedBottom: desktopCheck.clippedBottom, clippedRight: desktopCheck.clippedRight })}`);
        }
        evidence.poe1DesktopHover = { targetNodeId, clippedBottom: desktopCheck.clippedBottom };
      } else {
        // Real touch tap on Mobile
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: Math.round(pos.x), y: Math.round(pos.y), id: 1 }],
        });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-node-detail-card"]'))`, 'Mobile real tap detail card visible', 10_000);
        const mobileCheck = await cdp.evaluate(`(() => {
          const card = document.querySelector('[data-testid="mobile-node-detail-card"]');
          const sec = document.querySelector('[data-testid="mobile-timeless-tooltip-section"]');
          return {
            hasSection: Boolean(sec),
            text: card ? card.innerText : '',
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          };
        })()`);
        if (!mobileCheck.hasSection || !/永恒珠宝(替换|附加效果)/.test(mobileCheck.text)) {
          issues.push(`Mobile real tap Timeless card missing Chinese section: "${mobileCheck.text.slice(0, 140)}"`);
        }
        if (mobileCheck.overflow) {
          issues.push('Mobile horizontal overflow displaying Timeless node card');
        }

        // P1 #4 Mobile Tattoo / Node Override parity via real tap
        await cdpClick(cdp, viewport, visible('[data-testid="mobile-node-detail-card"] button[aria-label*="关闭"], [data-testid="mobile-node-detail-card"] button[aria-label*="Close"], [data-testid="mobile-node-detail-card"] button[aria-label*="關閉"]'), 'Close node details before tattoo tools');
        await setTreeToolsOpen(cdp, viewport, true);
        await waitForBrowser(cdp, `Boolean(${visible('[data-testid="tree-open-anoint-btn"]')})`, 'Mobile tree tools contents mounted');
        const tattooBtnExists = await cdp.evaluate(`Boolean(Array.from(document.querySelectorAll('[data-testid="open-tattoo-modal-btn"]')).find(b => b.getClientRects().length))`);
        if (!tattooBtnExists) {
          issues.push('PoE 1 mobile tools menu is missing the tattoo editor');
          await setTreeToolsOpen(cdp, viewport, false);
        }
        if (tattooBtnExists) {
          await openTreeToolButton(cdp, viewport, 'open-tattoo-modal-btn', 'Open Tattoo modal on mobile');
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tattoo-option"]'))`, 'Mobile tattoo options loaded');
          const tattooNodeId = await cdp.evaluate(`Number(document.querySelector('[data-testid="tattoo-node-select"]').value)`);
          await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="tattoo-option"]')).find(b => b.getClientRects().length)`, 'Select tattoo');
          await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="tattoo-apply-btn"]')).find(b => b.getClientRects().length)`, 'Apply tattoo');
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tattoo-active-name"]'))`, 'Tattoo applied');
          await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="planner-close-btn"]')).find(b => b.getClientRects().length)`, 'Close tattoo modal');
          await sleep(250);

          await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.centerOnNode?.(${tattooNodeId})`);
          await sleep(250);
          const tattooPos = await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.getNodeClientPos?.(${tattooNodeId})`);
          if (tattooPos) {
            await cdp.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x: Math.round(tattooPos.x), y: Math.round(tattooPos.y), id: 2 }],
            });
            await cdp.send('Input.dispatchTouchEvent', {
              type: 'touchEnd',
              touchPoints: [],
            });
            await sleep(250);
            const overrideCard = await cdp.evaluate(`(() => {
              const card = document.querySelector('[data-testid="mobile-node-detail-card"]');
              const overrideSec = document.querySelector('[data-testid="mobile-node-override-section"]');
              return {
                hasOverrideSec: Boolean(overrideSec),
                text: card ? card.innerText : '',
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              };
            })()`);
            if (!overrideCard.hasOverrideSec) {
              issues.push(`Mobile tap on tattooed node #${tattooNodeId} did not render override section: "${overrideCard.text.slice(0, 140)}"`);
            }
            if (overrideCard.overflow) {
              issues.push('Mobile horizontal overflow displaying tattooed node detail card');
            }
            evidence.poe1MobileTattoo = { tattooNodeId, hasOverrideSec: overrideCard.hasOverrideSec };
          }
        }
      }
    }

    if (gamesToTest.includes('poe2')) {
      const poe2 =
        builds.find((entry) => entry.id === 'poe2-stormweaver-spark') ??
        builds.find((entry) => entry.game === 'poe2');
      if (!poe2) {
        issues.push('Missing PoE 2 fixture for rare trade & zh-TW parity check');
        return;
      }

      // Exercise PoE 2 Trade2 + Traditional Chinese (zh-TW) parity
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW#pob=${poe2.pobCode.trim()}` });
      await waitForBrowser(
        cdp,
        `document.documentElement?.lang === 'zh-TW' && window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().calcReady === true && !['sample-poe1-arc', 'sample-poe2-spark'].includes(window.__WEBPOB_STATE__?.().build.id) && !window.__WEBPOB_STATE__?.().dataLoading`,
        'PoE 2 zh-TW rare trade fixture load',
      );
      await settledCalcSnapshot(cdp);

      await cdpClick(
        cdp,
        viewport,
        `Array.from(document.querySelectorAll('nav button, header button')).find(b => (b.textContent || '').trim() === '裝備')`,
        'Switch to 裝備 tab (PoE 2 zh-TW)',
      );
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="item-trade-search-link"]'))`, 'PoE 2 ItemsTab trade link visible');

      const selectedRarePoe2 = await cdp.evaluate(`(() => {
        const hasRareLink = () => {
          const link = document.querySelector('[data-testid="item-trade-search-link"]');
          return Boolean(link && /帶詞綴|带词缀/.test(link.textContent || ''));
        };
        if (hasRareLink()) return true;
        const rows = Array.from(document.querySelectorAll('main .pob-panel'));
        for (const row of rows) {
          if (row.querySelector('.text-yellow-200, .text-yellow-300, .text-amber-300, .text-blue-300')) {
            row.click();
            return true;
          }
        }
        return false;
      })()`);
      if (selectedRarePoe2) {
        await waitForBrowser(
          cdp,
          `/帶詞綴|带词缀/.test(document.querySelector('[data-testid="item-trade-search-link"]')?.textContent || '')`,
          'PoE 2 rare item selected',
          5_000,
        );
      }
      if (!selectedRarePoe2) {
        issues.push('Could not locate a PoE 2 Rare/Magic equipped item slot to test Trade2 modal');
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="item-trade-search-link"]')`, 'Open PoE 2 RareItemTradeModal');
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="rare-item-trade-modal"]'))`, 'PoE 2 RareItemTradeModal rendered');

        // Switch realm to tencent -> verify Trade2 Tencent CN endpoint + securable
        await cdp.evaluate(`(() => {
          const sel = document.querySelector('[data-testid="rare-trade-realm-select"]');
          if (sel) { sel.value = 'tencent'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        })()`);
        await sleep(150);
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="rare-trade-restrict-base"]')`, 'Uncheck PoE 2 restrict base');
        await sleep(150);

        const poe2Modal = await cdp.evaluate(`(() => {
          const modal = document.querySelector('[data-testid="rare-item-trade-modal"]');
          const labelText = document.querySelector('[data-testid="rare-trade-restrict-base"]')?.parentElement?.innerText || '';
          const openBtn = document.querySelector('[data-testid="rare-trade-open-btn"]');
          const href = openBtn ? openBtn.getAttribute('href') || '' : '';
          let parsed = null;
          try {
            const u = new URL(href);
            parsed = { originPath: u.origin + u.pathname, q: JSON.parse(u.searchParams.get('q') || '{}') };
          } catch {}
          return {
            overflow: modal ? modal.scrollWidth > modal.clientWidth : true,
            pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            matchedRows: document.querySelectorAll('[data-testid="rare-trade-matched-row"]').length,
            labelText,
            parsed,
          };
        })()`);

        if (poe2Modal.overflow || poe2Modal.pageOverflow) {
          issues.push(`PoE 2 zh-TW RareItemTradeModal horizontal overflow on ${viewport.name}`);
        }
        if (poe2Modal.matchedRows < 1) {
          issues.push('PoE 2 RareItemTradeModal expected >= 1 matched affix row');
        }
        if (poe2Modal.parsed?.originPath !== 'https://poe.game.qq.com/trade2/search/poe2') {
          issues.push(`PoE 2 RareItemTradeModal expected Tencent Trade2 URL, got ${poe2Modal.parsed?.originPath}`);
        }
        if (poe2Modal.parsed?.q?.query?.status?.option !== 'securable') {
          issues.push(`PoE 2 RareItemTradeModal expected status.option=securable, got ${poe2Modal.parsed?.q?.query?.status?.option}`);
        }
        if (!poe2Modal.parsed?.q?.query?.filters?.type_filters?.filters?.category?.option) {
          issues.push('PoE 2 RareItemTradeModal unchecking restrict-base should emit category option');
        }
        if (/\b(?:armour|accessory|weapon|jewel|flask)\.[a-z_]+\b/i.test(poe2Modal.labelText)) {
          issues.push(`Raw Trade2 category key leaked into zh-TW UI: "${poe2Modal.labelText}"`);
        }

        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
        await sleep(200);
        evidence.poe2TradeTw = { matchedRows: poe2Modal.matchedRows, labelText: poe2Modal.labelText };
      }

      // Part C (R3): PoE 2 Timeless Jewel (Undying Hate) real hover/tap tooltip + Weapon Set 1 -> 2 -> 1 active socket toggle
      const poe2TreeRaw = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/data/poe2-tree-0_5.json'), 'utf8'));
      const poe2Nodes = Object.values(poe2TreeRaw.nodes || {});
      let poe2SocketId = null;
      const rSq = 1800 * 1800;
      for (const n of poe2Nodes) {
        if (n.k !== 'J' || n.asc) continue;
        const nearKs = poe2Nodes.some(
          (other) =>
            other.id !== n.id &&
            !other.asc &&
            other.k === 'K' &&
            (other.x - n.x) ** 2 + (other.y - n.y) ** 2 <= rSq,
        );
        const nearSmall = poe2Nodes.some(
          (other) =>
            other.id !== n.id &&
            !other.asc &&
            other.k === 's' &&
            (other.x - n.x) ** 2 + (other.y - n.y) ** 2 <= rSq,
        );
        if (nearKs && nearSmall) {
          poe2SocketId = n.id;
          break;
        }
      }
      if (!poe2SocketId) {
        issues.push('Could not locate a PoE 2 jewel socket near keystone + small passives for R3 check');
      } else {
        // Compute a real connected path from Sorceress class start (54447) to poe2SocketId so PoE 2 connectivity pruning keeps it active in Set 1
        const poe2NodeById = new Map(poe2Nodes.map((n) => [n.id, n]));
        const sorcStart = poe2TreeRaw.classStartNodeIds?.Sorceress ?? 54447;
        const parentMap = new Map([[sorcStart, null]]);
        const q = [sorcStart];
        while (q.length > 0 && !parentMap.has(poe2SocketId)) {
          const cur = q.shift();
          for (const nextId of poe2NodeById.get(cur)?.adj || []) {
            if (parentMap.has(nextId)) continue;
            const nextNode = poe2NodeById.get(nextId);
            if (!nextNode || nextNode.asc) continue;
            parentMap.set(nextId, cur);
            q.push(nextId);
          }
        }
        const pathToSocket = [];
        for (let cur = poe2SocketId; cur !== null && cur !== undefined; cur = parentMap.get(cur)) {
          pathToSocket.push(cur);
        }
        const sharedPathNodes = pathToSocket.filter((id) => id !== poe2SocketId);
        const poe2TimelessXml = [
          '<PathOfBuilding2>',
          '  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver" buildName="PoE 2 Timeless Tooltip E2E" activeWeaponSet="1"/>',
          '  <Tree activeSpec="1">',
          `    <Spec title="Timeless Set1" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="1" nodes="${[...sharedPathNodes, poe2SocketId].join(',')}" weaponSet1Nodes="${poe2SocketId}" weaponSet2Nodes="">`,
          `      <WeaponSet1 nodes="${poe2SocketId}"/>`,
          `      <Sockets><Socket nodeId="${poe2SocketId}" itemId="1"/></Sockets>`,
          '    </Spec>',
          '  </Tree>',
          '  <Items activeItemSet="1">',
          '    <Item id="1">',
          'Rarity: UNIQUE',
          'Undying Hate',
          'Timeless Jewel',
          'Implicits: 0',
          'Glorifying the defilement of 12345 souls in tribute to Ulaman',
          'Passives in radius are Conquered by the Abyssals',
          '    </Item>',
          '    <ItemSet id="1"/>',
          '  </Items>',
          '  <Skills/><Config/><Notes/>',
          '</PathOfBuilding2>',
        ].join('\n');
        const poe2TimelessCode = deflateSync(poe2TimelessXml).toString('base64url');
        await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
        await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW&r3=1#pob=${poe2TimelessCode}` });
        await waitForBrowser(
          cdp,
          `document.documentElement?.lang === 'zh-TW' && window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__?.().dataLoading && Boolean(window.__WEBPOB_TREE_METRICS__)`,
          'PoE 2 Timeless E2E build load',
        );
        await waitForBrowser(cdp, `(window.__WEBPOB_TREE_METRICS__?.timelessAnnotatedCount ?? 0) > 0`, 'PoE 2 Timeless annotations active in Weapon Set 1', 20_000);

        // A tap on an unallocated passive also allocates its path in shared mode.
        // Inspect the allocated neighbour so the socket stays exclusive to set 1.
        const poe2TargetNodeId = sharedPathNodes[0];
        await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__.centerOnNode(${poe2TargetNodeId})`);
        await sleep(300);
        const poe2Pos = await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.getNodeClientPos?.(${poe2TargetNodeId})`);
        if (!poe2TargetNodeId || !poe2Pos) {
          issues.push('Could not resolve client coordinates for PoE 2 Timeless-affected node');
        } else if (!viewport.mobile) {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: poe2Pos.x, y: poe2Pos.y });
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tree-node-tooltip"]'))`, 'PoE 2 Desktop real hover Timeless tooltip', 10_000);
          const poe2DesktopTip = await cdp.evaluate(`(() => {
            const tip = document.querySelector('[data-testid="tree-node-tooltip"]');
            const sec = document.querySelector('[data-testid="timeless-tooltip-section"]');
            return {
              hasSection: Boolean(sec),
              text: tip ? tip.innerText : '',
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            };
          })()`);
          if (!poe2DesktopTip.hasSection || !/永恆珠寶(替換|附加效果)/.test(poe2DesktopTip.text)) {
            issues.push(`PoE 2 Desktop Timeless tooltip missing Traditional Chinese header: "${poe2DesktopTip.text.slice(0, 140)}"`);
          }
          if (!/貢品|貢禮|視野獻祭|遠目獻祭/.test(poe2DesktopTip.text)) {
            issues.push(`PoE 2 Desktop Timeless tooltip missing translated Undying Hate stats: "${poe2DesktopTip.text.slice(0, 140)}"`);
          }
          if (poe2DesktopTip.overflow) {
            issues.push('PoE 2 Desktop horizontal overflow while displaying Timeless tooltip');
          }
        } else {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: Math.round(poe2Pos.x), y: Math.round(poe2Pos.y), id: 3 }],
          });
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchEnd',
            touchPoints: [],
          });
          await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-node-detail-card"]'))`, 'PoE 2 Mobile real tap Timeless detail card', 10_000);
          const poe2MobileCard = await cdp.evaluate(`(() => {
            const card = document.querySelector('[data-testid="mobile-node-detail-card"]');
            const sec = document.querySelector('[data-testid="mobile-timeless-tooltip-section"]');
            return {
              hasSection: Boolean(sec),
              text: card ? card.innerText : '',
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            };
          })()`);
          if (!poe2MobileCard.hasSection || !/永恆珠寶(替換|附加效果)/.test(poe2MobileCard.text)) {
            issues.push(`PoE 2 Mobile Timeless card missing Traditional Chinese header: "${poe2MobileCard.text.slice(0, 140)}"`);
          }
          if (!/貢品|貢禮|視野獻祭|遠目獻祭/.test(poe2MobileCard.text)) {
            issues.push(`PoE 2 Mobile Timeless card missing translated Undying Hate stats: "${poe2MobileCard.text.slice(0, 140)}"`);
          }
          if (poe2MobileCard.overflow) {
            issues.push('PoE 2 Mobile horizontal overflow displaying Timeless node card');
          }
        }

        // Toggle Weapon Set 1 -> Weapon Set 2 -> verify inactive socket annotations drop to 0, then switch back to Set 1
        const mobileMenuBtn = `Array.from(document.querySelectorAll('header button[aria-expanded]')).find(b => /菜单|菜單|選單|menu/i.test(b.getAttribute('aria-label') || ''))`;
        const clickWeaponSet = async (setNum) => {
          const roman = setNum === 3 ? 'III' : setNum === 2 ? 'II' : 'I';
          const targetLabel = viewport.mobile ? `Set ${roman}` : roman;
          if (viewport.mobile) {
            const expanded = await cdp.evaluate(`(${mobileMenuBtn})?.getAttribute('aria-expanded')`);
            if (expanded !== 'true') {
              await cdpClick(cdp, viewport, mobileMenuBtn, 'Open mobile topbar menu');
              await sleep(150);
            }
          }
          await cdpClick(
            cdp,
            viewport,
            `${visible(`[data-testid="${viewport.mobile ? 'mobile' : 'topbar'}-weapon-set-${setNum}"]`)} || Array.from(document.querySelectorAll('header button')).find(b => (b.textContent || '').trim() === ${JSON.stringify(targetLabel)} && b.getClientRects().length > 0)`,
            `Switch PoE 2 Weapon Set to ${targetLabel}`,
          );
          await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.activeWeaponSet === ${setNum}`, `Selected weapon set ${setNum}`);
          if (viewport.mobile) {
            const expanded = await cdp.evaluate(`(${mobileMenuBtn})?.getAttribute('aria-expanded')`);
            if (expanded === 'true') {
              await cdpClick(cdp, viewport, mobileMenuBtn, 'Close mobile topbar menu');
            }
          }
        };

        await waitForBrowser(cdp, `(() => {
          const tree = JSON.parse(localStorage.getItem('webpob_state_v1')).build.tree;
          return tree.weaponSet1NodeIds.includes(${poe2SocketId}) && !tree.allocatedNodeIds.includes(${poe2SocketId});
        })()`, 'Timeless socket still exclusive to set 1 after inspection');
        await clickWeaponSet(2);
        await waitForBrowser(cdp, `(window.__WEBPOB_TREE_METRICS__?.timelessAnnotatedCount ?? -1) === 0`, 'PoE 2 inactive Weapon Set 2 clears Timeless annotations', 10_000);
        await clickWeaponSet(1);
        await waitForBrowser(cdp, `(window.__WEBPOB_TREE_METRICS__?.timelessAnnotatedCount ?? 0) > 0`, 'PoE 2 active Weapon Set 1 restores Timeless annotations', 10_000);
        evidence.poe2TimelessWeaponSet = { poe2SocketId, poe2TargetNodeId, set2Cleared: true, set1Restored: true };

        // Part C2 (Issue #66): create a Timeless Jewel from scratch and round-trip a conquered notable.
        evidence.poe2HeroicTragedyConquered = await verifyHeroicTragedyJourney(cdp, viewport, issues);

        // Part D (R4): Desktop overflowing tooltip must be interactively wheel-scrollable to reveal bottom lines
        if (!viewport.mobile) {
          const longStats = Array.from({ length: 42 }, (_, idx) => `+${idx + 1} to Maximum Life`).join('\n');
          const longXml = [
            '<PathOfBuilding2>',
            '  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver" buildName="Long Tooltip Scroll E2E" activeWeaponSet="1"/>',
            '  <Tree activeSpec="1">',
            `    <Spec title="Long Override" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="1" nodes="${poe2TargetNodeId}">`,
            '      <Overrides>',
            `        <Override nodeId="${poe2TargetNodeId}" dn="Long Scrollable Override">${longStats}</Override>`,
            '      </Overrides>',
            '    </Spec>',
            '  </Tree>',
            '  <Items activeItemSet="1"><ItemSet id="1"/></Items><Skills/><Config/><Notes/>',
            '</PathOfBuilding2>',
          ].join('\n');
          const longCode = deflateSync(longXml).toString('base64url');
          await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
          await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN&case=longtip#pob=${longCode}` });
          await waitForBrowser(
            cdp,
            `window.__WEBPOB_STATE__?.().build.game === 'poe2' && window.__WEBPOB_STATE__?.().build.name === 'Long Tooltip Scroll E2E' && window.__WEBPOB_STATE__?.().calcReady === true && !window.__WEBPOB_STATE__?.().dataLoading && Boolean(window.__WEBPOB_TREE_METRICS__)`,
            'Long tooltip scroll fixture load',
          );
          await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.centerOnNode?.(${poe2TargetNodeId})`);
          await sleep(250);
          const longPos = await cdp.evaluate(`window.__WEBPOB_TREE_METRICS__?.getNodeClientPos?.(${poe2TargetNodeId})`);
          if (longPos) {
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: longPos.x, y: longPos.y });
            await waitForBrowser(
              cdp,
              `(() => { const el = document.querySelector('[data-testid="tree-node-tooltip"]'); return Boolean(el && el.scrollHeight > el.clientHeight + 20 && getComputedStyle(el).pointerEvents === 'auto'); })()`,
              'Overflowing desktop tooltip interactive scroll ready',
              10_000,
            );
            const tipCenter = await cdp.evaluate(`(() => {
              const r = document.querySelector('[data-testid="tree-node-tooltip"]').getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`);
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tipCenter.x, y: tipCenter.y });
            await sleep(80);
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: tipCenter.x, y: tipCenter.y, deltaX: 0, deltaY: 420 });
            await sleep(150);
            const scrollCheck = await cdp.evaluate(`(() => {
              const el = document.querySelector('[data-testid="tree-node-tooltip"]');
              return el ? { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, pointerEvents: getComputedStyle(el).pointerEvents } : null;
            })()`);
            if (!scrollCheck || !(scrollCheck.scrollTop > 0)) {
              issues.push(`Overflowing desktop tooltip failed to wheel-scroll: ${JSON.stringify(scrollCheck)}`);
            }
            evidence.desktopLongTooltipScroll = scrollCheck;
          }
        }
      }
    }

    return evidence;
  });
}

async function verifyNativeFeedbackModal(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const openFeedbackModal = async (localeLabel) => {
      if (viewport.mobile) {
        const menuLocator = `Array.from(document.querySelectorAll('header button[aria-expanded]')).find(b => /菜单|菜單|選單|menu/i.test(b.getAttribute('aria-label') || ''))`;
        await cdpClick(cdp, viewport, menuLocator, `Open mobile menu (${localeLabel})`);
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="mobile-feedback-btn"]'))`, `Mobile feedback button (${localeLabel})`, 10_000);
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-feedback-btn"]')`, `Click mobile feedback button (${localeLabel})`);
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="topbar-feedback-btn"]')`, `Click topbar feedback button (${localeLabel})`);
      }
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="feedback-modal"]'))`, `Feedback modal (${localeLabel})`, 15_000);
    };

    // 1. zh-CN flow: open modal, verify 0 overflow, validation fallback, and mocked POST /api/feedback submit -> #FB-88
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await navigateToSample(cdp, 'zh-CN', gameFilter);
    await waitForBrowser(cdp, `typeof window.__WEBPOB_STATE__ === 'function' && window.__WEBPOB_STATE__().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'Feedback E2E zh-CN load');
    await openFeedbackModal('zh-CN');

    const zhCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      return {
        text: modal ? modal.innerText : '',
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (zhCheck.modalOverflow || zhCheck.pageOverflow) {
      issues.push(`zh-CN feedback modal overflow: modal=${zhCheck.modalOverflow}, page=${zhCheck.pageOverflow}`);
    }
    if (!zhCheck.text.includes('问题反馈与建议')) {
      issues.push(`zh-CN feedback modal missing title: "${zhCheck.text.slice(0, 120)}"`);
    }

    // Category pill toggle + short description validation + fallback copy button
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-category-feature"]')`, 'Select feature category');
    await fillControl(cdp, `document.querySelector('[data-testid="feedback-description-input"]')`, 'abc');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-submit-btn"]')`, 'Submit short description');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="feedback-error-alert"]') && document.querySelector('[data-testid="feedback-copy-fallback-btn"]'))`, 'Short description error & fallback copy button', 10_000);

    // Intercept /api/feedback POST & /api/feedback-board GET to verify client redaction, #FB-88 ticket persistence,
    // pending-ticket reassurance banner, and pinned "我提交的" badge without touching live GitHub/Telegram/R2
    await cdp.evaluate(`(() => {
      window.__WEBPOB_FEEDBACK_CAPTURE__ = null;
      window.__WEBPOB_MOCK_BOARD_ITEMS__ = [
        {
          ticketId: 'FB-2',
          category: 'calc',
          game: 'poe2',
          status: 'fixed',
          title: {
            'zh-CN': '古灵升华与狐狸雕像全局品质未生效',
            'zh-TW': '古靈昇華與狐狸神像全域品質未生效',
            en: 'Gemling + Fox Idol global quality not applied',
          },
          note: {
            'zh-CN': '已统一按主技能解析并展示最终品质徽标。',
            'zh-TW': '已統一按主技能解析並展示最終品質徽標。',
            en: 'Unified active skill quality resolution.',
          },
          fixedInVersion: 'v0.5.4',
          updatedDate: '2026-12-06',
        },
        {
          ticketId: 'FB-5',
          category: 'import',
          game: 'poe1',
          status: 'in_progress',
          title: {
            'zh-CN': '分享链接导入提示优化中',
            'zh-TW': '分享連結匯入提示最佳化中',
            en: 'Improving share-link import guidance',
          },
          updatedDate: '2026-12-05',
        },
      ];
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.endsWith('/api/feedback')) {
          window.__WEBPOB_FEEDBACK_CAPTURE__ = JSON.parse(String(init && init.body || '{}'));
          return new Response(JSON.stringify({ ok: true, issueNumber: 88, ticketId: 'FB-88', imagesUploaded: 0 }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/feedback-board')) {
          return new Response(JSON.stringify({
            ok: true,
            schemaVersion: 1,
            updatedAt: '2026-12-06T03:00:00Z',
            items: window.__WEBPOB_MOCK_BOARD_ITEMS__,
          }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return origFetch(input, init);
      };
    })()`);

    await fillControl(cdp, `document.querySelector('[data-testid="feedback-description-input"]')`, 'Testing native feedback modal with POESESSID=secret_leak_check');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-submit-btn"]')`, 'Submit valid feedback');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="feedback-success-card"]'))`, 'Feedback success card', 10_000);

    const submitVerify = await cdp.evaluate(`(() => {
      const ticket = document.querySelector('[data-testid="feedback-ticket-id"]')?.textContent?.trim() || '';
      const captured = window.__WEBPOB_FEEDBACK_CAPTURE__;
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      return {
        ticket,
        category: captured?.category || '',
        description: captured?.description || '',
        hasPobCode: Boolean(captured?.pobCode && captured.pobCode.length > 20),
        hasViewBoardBtn: Boolean(document.querySelector('[data-testid="feedback-view-board-btn"]')),
        overflow: modal ? modal.scrollWidth > modal.clientWidth : true,
      };
    })()`);
    if (submitVerify.ticket !== '#FB-88') issues.push(`Expected ticket #FB-88, got "${submitVerify.ticket}"`);
    if (submitVerify.category !== 'feature') issues.push(`Expected category "feature", got "${submitVerify.category}"`);
    if (submitVerify.description.includes('secret_leak_check') || !submitVerify.description.includes('[REDACTED]')) {
      issues.push(`Client-side POESESSID redaction failed: "${submitVerify.description}"`);
    }
    if (!submitVerify.hasPobCode) issues.push('Attached build PoB code missing from submitted payload');
    if (!submitVerify.hasViewBoardBtn) issues.push('Success card missing "查看修复进展" quick button');
    if (submitVerify.overflow) issues.push('Horizontal overflow on feedback success card');

    // 1b. Switch to "修复进展" board tab via success CTA -> verify pending #FB-88 banner, filtering, and search
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-view-board-btn"]')`, 'Open fix progress board from success card');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="feedback-board-list"]') && document.querySelector('[data-testid="feedback-pending-tickets-banner"]'))`, 'Feedback board & pending ticket banner', 10_000);
    const boardPendingCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      const banner = document.querySelector('[data-testid="feedback-pending-tickets-banner"]')?.textContent || '';
      const ids = Array.from(document.querySelectorAll('[data-testid="feedback-board-item"]')).map(el => el.getAttribute('data-ticket-id'));
      return {
        banner,
        ids,
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (!boardPendingCheck.banner.includes('#FB-88')) {
      issues.push(`Pending ticket banner missing #FB-88: "${boardPendingCheck.banner}"`);
    }
    if (boardPendingCheck.ids.join(',') !== 'FB-2,FB-5') {
      issues.push(`Expected initial board items [FB-2,FB-5], got [${boardPendingCheck.ids.join(',')}]`);
    }
    if (boardPendingCheck.modalOverflow || boardPendingCheck.pageOverflow) {
      issues.push(`zh-CN feedback board overflow: modal=${boardPendingCheck.modalOverflow}, page=${boardPendingCheck.pageOverflow}`);
    }

    // Filter fixed-only & search by ticket ID
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-board-filter-fixed"]')`, 'Filter fixed feedback items');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="feedback-board-item"]').length === 1`, 'Fixed filter count === 1', 5_000);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-board-filter-all"]')`, 'Reset board filter to all');
    await fillControl(cdp, `document.querySelector('[data-testid="feedback-board-search-input"]')`, 'FB-5');
    await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="feedback-board-item"]').length === 1 && document.querySelector('[data-testid="feedback-board-item"]')?.getAttribute('data-ticket-id') === 'FB-5'`, 'Search FB-5 on board', 5_000);
    await fillControl(cdp, `document.querySelector('[data-testid="feedback-board-search-input"]')`, '');

    // 1c. Simulate #FB-88 published on the board (with older date) -> refresh -> verify pinned at top with "我提交的" badge
    await cdp.evaluate(`(() => {
      window.__WEBPOB_MOCK_BOARD_ITEMS__.push({
        ticketId: 'FB-88',
        category: 'feature',
        game: 'poe1',
        status: 'received',
        title: { 'zh-CN': '已受理的本地提交单号测试', 'zh-TW': '已受理的本機提交單號測試', en: 'Triaged user ticket test' },
        updatedDate: '2026-12-03',
      });
    })()`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-board-refresh-btn"]')`, 'Refresh feedback board');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="feedback-pending-tickets-banner"]') && document.querySelector('[data-testid="feedback-board-item"]')?.getAttribute('data-ticket-id') === 'FB-88'`, 'Pinned #FB-88 on board', 10_000);
    const pinnedCheck = await cdp.evaluate(`(() => {
      const first = document.querySelector('[data-testid="feedback-board-item"]');
      const badge = first?.querySelector('[data-testid="feedback-my-ticket-badge"]')?.textContent?.trim() || '';
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      return {
        firstId: first?.getAttribute('data-ticket-id') || '',
        firstMine: first?.getAttribute('data-mine') || '',
        badge,
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
      };
    })()`);
    if (pinnedCheck.firstId !== 'FB-88' || pinnedCheck.firstMine !== 'true' || !pinnedCheck.badge.includes('我提交的')) {
      issues.push(`Expected #FB-88 pinned with "我提交的" badge, got ${JSON.stringify(pinnedCheck)}`);
    }
    if (pinnedCheck.modalOverflow) issues.push('Horizontal overflow on pinned board card');

    // 2. zh-TW locale parity + board tab + 0 overflow (keep localStorage #FB-88 persisted across navigation!)
    await navigateToSample(cdp, 'zh-TW', gameFilter);
    await waitForBrowser(cdp, `document.documentElement?.lang === 'zh-TW' && typeof window.__WEBPOB_STATE__ === 'function' && window.__WEBPOB_STATE__().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'Feedback E2E zh-TW load');
    await openFeedbackModal('zh-TW');
    const twCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      return {
        text: modal ? modal.innerText : '',
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (twCheck.modalOverflow || twCheck.pageOverflow) {
      issues.push(`zh-TW feedback modal overflow: modal=${twCheck.modalOverflow}, page=${twCheck.pageOverflow}`);
    }
    if (!twCheck.text.includes('問題回饋與建議') || !twCheck.text.includes('送出回饋') || !twCheck.text.includes('修復進展')) {
      issues.push(`zh-TW feedback modal missing Traditional Chinese copy: "${twCheck.text.slice(0, 140)}"`);
    }

    await cdp.evaluate(`(() => {
      const origFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.includes('/api/feedback-board')) {
          return new Response(JSON.stringify({
            ok: true,
            schemaVersion: 1,
            updatedAt: '2026-12-06T03:00:00Z',
            items: [
              {
                ticketId: 'FB-2',
                category: 'calc',
                game: 'poe2',
                status: 'fixed',
                title: {
                  'zh-CN': '古灵升华与狐狸雕像全局品质未生效',
                  'zh-TW': '古靈昇華與狐狸神像全域品質未生效',
                  en: 'Gemling + Fox Idol global quality not applied',
                },
                fixedInVersion: 'v0.5.4',
                updatedDate: '2026-12-06',
              },
            ],
          }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return origFetch(input, init);
      };
    })()`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="feedback-tab-board"]')`, 'Switch to zh-TW fix progress tab');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="feedback-board-list"]') && document.querySelector('[data-testid="feedback-pending-tickets-banner"]'))`, 'zh-TW feedback board rendered', 10_000);
    const twBoardCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="feedback-modal"]');
      const banner = document.querySelector('[data-testid="feedback-pending-tickets-banner"]')?.textContent || '';
      return {
        text: modal ? modal.innerText : '',
        banner,
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (twBoardCheck.modalOverflow || twBoardCheck.pageOverflow) {
      issues.push(`zh-TW feedback board overflow: modal=${twBoardCheck.modalOverflow}, page=${twBoardCheck.pageOverflow}`);
    }
    if (!twBoardCheck.text.includes('排查修復中') || !twBoardCheck.text.includes('已修復') || !twBoardCheck.text.includes('古靈昇華') || !twBoardCheck.banner.includes('#FB-88')) {
      issues.push(`zh-TW feedback board missing Traditional copy or persisted #FB-88 banner: "${twBoardCheck.text.slice(0, 180)}"`);
    }

    return { submitVerify, pinnedCheck };
  });
}

async function verifyUpdateNotification(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const versionBtnSelector = viewport.mobile
      ? '[data-testid="mobile-version-btn"]'
      : '[data-testid="topbar-version-btn"]';
    const btnSelector = viewport.mobile
      ? '[data-testid="mobile-update-btn"]'
      : '[data-testid="topbar-update-btn"]';

    // 0. Fresh visit on latest version: always-visible version badge with unread dot (no auto-popup),
    //    opens What's New changelog modal with PoE 2 1.0 notes & manual "Check for Updates", and clears unread dot after viewing.
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await navigateToSample(cdp, 'zh-CN', gameFilter);
    await waitForBrowser(
      cdp,
      `typeof window.__WEBPOB_STATE__ === 'function' && window.__WEBPOB_STATE__().calcReady === true && !window.__WEBPOB_STATE__().dataLoading && Boolean(document.querySelector('${versionBtnSelector}'))`,
      `Current-version badge (${viewport.mobile ? 'mobile' : 'desktop'})`,
      12_000,
    );
    const currentBadgeCheck = await cdp.evaluate(`(() => {
      const btn = document.querySelector('${versionBtnSelector}');
      const rect = btn ? btn.getBoundingClientRect() : null;
      return {
        unseen: btn ? btn.getAttribute('data-unseen') : null,
        modalAutoOpened: Boolean(document.querySelector('[data-testid="update-notes-modal"]')),
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        inTopRight: Boolean(rect && rect.top >= 0 && rect.top < 64 && rect.right <= window.innerWidth + 1 && rect.left > window.innerWidth * 0.45),
      };
    })()`);
    if (currentBadgeCheck.modalAutoOpened) {
      issues.push('Changelog modal must NOT auto-open on initial load');
    }
    if (currentBadgeCheck.unseen !== 'true' || currentBadgeCheck.pageOverflow || !currentBadgeCheck.inTopRight) {
      issues.push(`Current-version top-right indicator invalid: ${JSON.stringify(currentBadgeCheck)}`);
    }

    await cdpClick(cdp, viewport, `document.querySelector('${versionBtnSelector}')`, 'Open current-version changelog modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="update-notes-modal"]'))`, 'Changelog modal visible', 10_000);
    const changelogCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="update-notes-modal"]');
      const changelogList = modal ? modal.querySelector('[data-testid="update-changelog-list"]') : null;
      const nonEmptyReleaseNoteItems = modal
        ? Array.from(modal.querySelectorAll('li')).filter((li) => (li.textContent || '').trim().length > 0)
        : [];
      return {
        text: modal ? modal.innerText : '',
        hasChangelogList: Boolean(changelogList),
        releaseNoteItemCount: nonEmptyReleaseNoteItems.length,
        hasCheckBtn: Boolean(document.querySelector('[data-testid="update-check-now-btn"]')),
        hasCloseBtn: Boolean(document.querySelector('[data-testid="update-close-btn"]')),
        hasRefreshBtn: Boolean(document.querySelector('[data-testid="update-refresh-btn"]')),
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (
      !changelogCheck.hasCheckBtn ||
      !changelogCheck.hasCloseBtn ||
      changelogCheck.hasRefreshBtn ||
      changelogCheck.modalOverflow ||
      changelogCheck.pageOverflow ||
      !changelogCheck.hasChangelogList ||
      changelogCheck.releaseNoteItemCount < 1 ||
      !/v\d+\.\d+\.\d+/.test(changelogCheck.text) ||
      changelogCheck.text.trim().length < 60
    ) {
      issues.push(`Current-version changelog modal check failed: ${JSON.stringify({ ...changelogCheck, text: changelogCheck.text.slice(0, 180) })}`);
    }

    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="update-check-now-btn"]')`, 'Click Check for Updates');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="update-check-feedback"]'))`,
      'Manual up-to-date check feedback visible',
      10_000,
    );
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="update-close-btn"]')`, 'Close changelog modal');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="update-notes-modal"]')`, 'Changelog modal closed', 5_000);
    const seenAfterClose = await cdp.evaluate(`({
      seen: localStorage.getItem('webpob_last_seen_version_v1') || '',
      desktopUnseen: document.querySelector('[data-testid="topbar-version-btn"]')?.getAttribute('data-unseen') || null,
      mobileUnseen: document.querySelector('[data-testid="mobile-version-btn"]')?.getAttribute('data-unseen') || null,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    })`);
    if (
      !seenAfterClose.seen ||
      seenAfterClose.pageOverflow ||
      (!viewport.mobile && seenAfterClose.desktopUnseen !== 'false') ||
      (viewport.mobile && seenAfterClose.mobileUnseen !== 'false')
    ) {
      issues.push(`Expected persistent header version button with data-unseen="false" after viewing: ${JSON.stringify(seenAfterClose)}`);
    }

    const mockVersionPayload = {
      version: '9.9.9',
      gitSha: '9999999',
      gitTag: 'v9.9.9',
      branch: 'main',
      builtAt: '2026-12-06T12:00:00.000Z',
      changelog: [
        {
          version: '9.9.9',
          date: '2026-12-06',
          notes: {
            'zh-CN': ['测试新版本说明：站内反馈与更新日志弹窗上线'],
            'zh-TW': ['測試新版本說明：站內回饋與更新日誌彈窗上線'],
            en: ['Test release note: native feedback & update notes modal'],
          },
        },
      ],
    };

    // Intercept /version.json BEFORE page load to prove ZERO automatic background probing happens,
    // and that v9.9.9 is ONLY discovered after the user explicitly clicks manual "Check for Updates".
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__WEBPOB_NO_RELOAD_TOKEN__ = 'stay-put-' + Math.random().toString(36).slice(2);
        window.__WEBPOB_VERSION_FETCH_COUNT__ = 0;
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (url.includes('/version.json')) {
            window.__WEBPOB_VERSION_FETCH_COUNT__ += 1;
            return new Response(${JSON.stringify(JSON.stringify(mockVersionPayload))}, {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return origFetch(input, init);
        };
      })();`,
    });

    // 1. zh-CN: verify ZERO background /version.json requests even after waiting & visibility/online events
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await navigateToSample(cdp, 'zh-CN', gameFilter);
    await waitForBrowser(cdp, `typeof window.__WEBPOB_STATE__ === 'function' && window.__WEBPOB_STATE__().calcReady === true && !window.__WEBPOB_STATE__().dataLoading`, 'Update E2E zh-CN load');
    const initialToken = await cdp.evaluate(`window.__WEBPOB_NO_RELOAD_TOKEN__`);

    await cdp.evaluate(`(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
    })()`);
    await sleep(3500);

    const passiveCheck = await cdp.evaluate(`(() => {
      const updateBtn = document.querySelector('${btnSelector}');
      const versionBtn = document.querySelector('${versionBtnSelector}');
      const rect = versionBtn ? versionBtn.getBoundingClientRect() : null;
      return {
        versionFetchCount: window.__WEBPOB_VERSION_FETCH_COUNT__,
        autoUpdateBtnAppeared: Boolean(updateBtn),
        modalAutoOpened: Boolean(document.querySelector('[data-testid="update-notes-modal"]')),
        token: window.__WEBPOB_NO_RELOAD_TOKEN__,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        inTopRight: Boolean(rect && rect.top >= 0 && rect.top < 64 && rect.right <= window.innerWidth + 1 && rect.left > window.innerWidth * 0.45),
      };
    })()`);
    if (passiveCheck.versionFetchCount !== 0) {
      issues.push(`P0 regression: /version.json was polled automatically without user action (count=${passiveCheck.versionFetchCount})`);
    }
    if (passiveCheck.autoUpdateBtnAppeared) {
      issues.push('P0 regression: update button appeared automatically without manual check');
    }
    if (passiveCheck.modalAutoOpened) {
      issues.push('Update modal must NOT auto-open and interrupt user');
    }
    if (passiveCheck.token !== initialToken) {
      issues.push('Page must NOT auto-reload during an active session');
    }
    if (passiveCheck.pageOverflow) {
      issues.push('Horizontal overflow on top-right version indicator');
    }
    if (!passiveCheck.inTopRight) {
      issues.push(`Version indicator is not positioned in top-right header: ${JSON.stringify(passiveCheck)}`);
    }

    // 2. Open version modal manually -> click manual "Check for Updates" -> discovers v9.9.9 with zh-CN changelog & manual refresh
    await cdpClick(cdp, viewport, `document.querySelector('${versionBtnSelector}')`, 'Open version modal for manual check');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="update-check-now-btn"]'))`, 'Manual check button visible', 10_000);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="update-check-now-btn"]')`, 'Click manual Check for Updates');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="update-refresh-btn"]'))`, 'Manual check discovered v9.9.9', 10_000);

    const modalCheck = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="update-notes-modal"]');
      return {
        versionFetchCount: window.__WEBPOB_VERSION_FETCH_COUNT__,
        text: modal ? modal.innerText : '',
        latestBadge: document.querySelector('[data-testid="update-latest-version-badge"]')?.textContent?.trim() || '',
        hasRefreshBtn: Boolean(document.querySelector('[data-testid="update-refresh-btn"]')),
        hasLaterBtn: Boolean(document.querySelector('[data-testid="update-later-btn"]')),
        modalOverflow: modal ? modal.scrollWidth > modal.clientWidth : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    if (modalCheck.versionFetchCount !== 1) {
      issues.push(`Expected exactly 1 manual /version.json fetch, got ${modalCheck.versionFetchCount}`);
    }
    if (modalCheck.modalOverflow || modalCheck.pageOverflow) {
      issues.push(`Update notes modal overflow: modal=${modalCheck.modalOverflow}, page=${modalCheck.pageOverflow}`);
    }
    if (!modalCheck.latestBadge.includes('v9.9.9')) {
      issues.push(`Expected latest version badge v9.9.9, got "${modalCheck.latestBadge}"`);
    }
    if (!modalCheck.text.includes('测试新版本说明：站内反馈与更新日志弹窗上线')) {
      issues.push(`Missing zh-CN changelog text in modal: "${modalCheck.text.slice(0, 180)}"`);
    }
    if (!modalCheck.hasRefreshBtn || !modalCheck.hasLaterBtn) {
      issues.push(`Missing refresh/later buttons: ${JSON.stringify(modalCheck)}`);
    }

    // 3. Click "Later" -> modal closes without reloading, top-right badge stays accessible
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="update-later-btn"]')`, 'Click Later button');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="update-notes-modal"]')`, 'Update modal closes on Later', 5_000);
    const afterLater = await cdp.evaluate(`({
      token: window.__WEBPOB_NO_RELOAD_TOKEN__,
      btnStillVisible: Boolean(document.querySelector('${btnSelector}')),
    })`);
    if (afterLater.token !== initialToken) {
      issues.push('Clicking Later unexpectedly reloaded the page');
    }
    if (!afterLater.btnStillVisible) {
      issues.push('Top-right update button disappeared after clicking Later');
    }

    // 3b. Verify one-click manual Save button (and Desktop Ctrl+S shortcut) saves without overflow or reload
    if (!viewport.mobile) {
      const saveBtnVisible = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="topbar-save-btn"]'))`);
      if (!saveBtnVisible) {
        issues.push('Missing desktop topbar-save-btn');
      } else {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="topbar-save-btn"]')`, 'Click desktop Quick Save button');
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="manual-save-toast"]'))`, 'Manual save toast visible after click', 5_000);
        const saveOverflow = await cdp.evaluate(`document.documentElement.scrollWidth > document.documentElement.clientWidth`);
        if (saveOverflow) issues.push('Horizontal overflow after desktop quick-save');
      }
      // Exercise Ctrl+S keyboard shortcut directly
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', modifiers: 2, windowsVirtualKeyCode: 83 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', modifiers: 2, windowsVirtualKeyCode: 83 });
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="manual-save-toast"]'))`, 'Manual save toast visible after Ctrl+S', 5_000);
      const tokenAfterSave = await cdp.evaluate(`window.__WEBPOB_NO_RELOAD_TOKEN__`);
      if (tokenAfterSave !== initialToken) {
        issues.push('Manual Save / Ctrl+S unexpectedly reloaded the page');
      }
    }

    // 4. zh-TW locale parity check (strictly manual-only)
    await navigateToSample(cdp, 'zh-TW', gameFilter);
    await waitForBrowser(cdp, `document.documentElement?.lang === 'zh-TW' && Boolean(document.querySelector('${versionBtnSelector}'))`, 'Update E2E zh-TW version btn', 12_000);
    await cdpClick(cdp, viewport, `document.querySelector('${versionBtnSelector}')`, 'Open version modal (zh-TW)');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="update-check-now-btn"]'))`, 'Manual check button (zh-TW)', 10_000);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="update-check-now-btn"]')`, 'Click manual Check for Updates (zh-TW)');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="update-refresh-btn"]'))`, 'Update modal (zh-TW)', 10_000);
    const twText = await cdp.evaluate(`document.querySelector('[data-testid="update-notes-modal"]')?.innerText || ''`);
    if (!twText.includes('測試新版本說明：站內回饋與更新日誌彈窗上線') || !twText.includes('立即重新整理更新')) {
      issues.push(`zh-TW update modal missing Traditional Chinese copy: "${twText.slice(0, 180)}"`);
    }

    return { passiveCheck, modalCheck };
  });
}

async function verifyQualityBadgesAndSelfChill(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {

    const evidence = {};
    if (gameFilter !== 'poe2') {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="E2E: Quality Badges &amp; Self-Chill"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Gloves Dual">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemCleave" skillId="Cleave" nameSpec="Cleave" level="20" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Non-Main Enhance">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemEnhance" skillId="SupportEnhance" nameSpec="Enhance" level="4" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Spell Quality Gloves
Sorcerer Gloves
Quality: 0
Sockets: W-W-W-W
Implicits: 0
+10% to Quality of Socketed Spell Gems
    </Item>
    <Item id="2">
Rarity: RARE
Local Quality Helm
Hubris Circlet
Quality: 0
Sockets: W-W-W-W
Implicits: 0
+6% to Quality of Socketed Gems
    </Item>
    <Item id="3">
Rarity: UNIQUE
Winterweave
Coral Ring
Implicits: 0
The Effect of Chill on you is reversed
    </Item>
    <ItemSet id="1">
      <Slot name="Gloves" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+5% to Quality of all Skill Gems"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`;
      const code = deflateSync(Buffer.from(xml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${code}` });
      await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      return document.documentElement?.lang === 'zh-CN' && s && !s.dataLoading && s.calcReady === true &&
        s.build.game === 'poe1' && !s.build.id.startsWith('sample-');
    })()`, 'Quality/Self-Chill build import');
      const beforeSnap = await settledCalcSnapshot(cdp);

      // 1. Skills tab: verify exact per-active-gem quality badges (+15% -> 35% Fireball, +5% -> 25% Cleave, +35% -> 55% non-main Arc) + 0 overflow
      await cdpClick(cdp, viewport, navButton('技能'), 'Skills tab');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="effective-gem-quality-badge"]').length >= 3`, 'Effective gem quality badges');
      const badgeTexts = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="effective-gem-quality-badge"]')).map(el => el.textContent?.trim() || '')`);
      const expectedBadges = ['+15% → 35%', '+5% → 25%', '+35% → 55%'];
      for (const exp of expectedBadges) {
        if (!badgeTexts.includes(exp)) {
          issues.push(`Skills tab missing expected quality badge "${exp}", got: ${JSON.stringify(badgeTexts)}`);
        }
      }
      await inspectFunctionalTab(cdp, `Skills quality badges (${viewport.name})`, issues);

      // 2. Calcs tab: verify Q35% display + 0 horizontal overflow
      await cdpClick(cdp, viewport, navButton('计算明细'), 'Calcs tab');
      await waitForBrowser(cdp, `Boolean(document.querySelector('main')?.innerText?.includes('Q35%'))`, 'Calcs Q35% header');
      await inspectFunctionalTab(cdp, `Calcs quality header (${viewport.name})`, issues);

      // 3. Config tab: verify Winterweave makes Player Chilled visible under Relevant Only, toggle ON & set 30% -> +30% DPS & MoveSpeed, 0 overflow
      await cdpClick(cdp, viewport, navButton('配置'), 'Config tab');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-player-chilled"]'))`, 'Config Self-Chill toggle');
      await inspectFunctionalTab(cdp, `Config Self-Chill (${viewport.name})`, issues);

      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-player-chilled"]')`, 'Toggle Player Chilled ON');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-player-chill-effect"]'))`, 'Self-Chill effect input');
      await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-testid="config-player-chill-effect"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '30');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
      await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      const persisted = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}');
      return s && s.calcReady === true &&
        Number(persisted?.build?.config?.rawInputs?.conditionChilledEffect) === 30;
    })()`, 'Self-Chill 30% committed');
      const afterSnap = await settledCalcSnapshot(cdp);
      const hitDpsRatio = (afterSnap.hitDps || 0) / Math.max(1, beforeSnap.hitDps || 1);
      if (Math.abs(hitDpsRatio - 1.3) > 0.02) {
        issues.push(`Expected Winterweave 30% Reverse-Chill to boost Hit DPS by ~1.30x, got ${hitDpsRatio.toFixed(3)}x (${beforeSnap.hitDps} -> ${afterSnap.hitDps})`);
      }
      const moveSpeedRatio = (afterSnap.movementSpeedPct || 0) / Math.max(1, beforeSnap.movementSpeedPct || 1);
      if (Math.abs(moveSpeedRatio - 1.3) > 0.02) {
        issues.push(`Expected Winterweave 30% Reverse-Chill to boost Movement Speed by ~1.30x, got ${moveSpeedRatio.toFixed(3)}x (${beforeSnap.movementSpeedPct}% -> ${afterSnap.movementSpeedPct}%)`);
      }
      const pageOverflowAfter = await cdp.evaluate(`document.documentElement.scrollWidth > document.documentElement.clientWidth`);
      if (pageOverflowAfter) {
        issues.push(`Horizontal overflow after enabling Self-Chill on ${viewport.name}`);
      }
      Object.assign(evidence, { badgeTexts, hitDpsRatio, moveSpeedRatio });
    }

    if (gameFilter !== 'poe1') {
      // 4. PoE 2 + zh-TW check: Fox Idol (狐狸神像) quality badge + Sierran Inheritance Self-Chill UI & 0 overflow
      const poe2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="E2E: PoE2 Fox Idol &amp; Sierran"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,33824,42253"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Ghost Dance">
        <Gem gemId="Metadata/Items/Gems/SkillGemGhostDance" skillId="GhostDancePlayer" nameSpec="Ghost Dance" variantId="GhostDance" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemDiallasDesire" skillId="SupportDiallasDesirePlayer" nameSpec="Dialla's Desire" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Sierran Inheritance
Marabout Garb
Sockets: S
Rune: 狐狸神像
Implicits: 1
{rune}Bonded: +5% to Quality of all Skills
The Effect of Chill on you is reversed
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`;
      const poe2Code = deflateSync(Buffer.from(poe2Xml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW#pob=${poe2Code}` });
      await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      return document.documentElement?.lang === 'zh-TW' && s && !s.dataLoading && s.calcReady === true &&
        s.build.game === 'poe2' && !s.build.id.startsWith('sample-');
    })()`, 'PoE 2 Fox Idol / Sierran zh-TW import');
      const poe2Before = await settledCalcSnapshot(cdp);

      await cdpClick(cdp, viewport, navButton('技能'), 'PoE 2 Skills tab (zh-TW)');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="effective-gem-quality-badge"]').length >= 2`, 'PoE 2 Fox Idol + Ghost Dance quality badges');
      const poe2Badges = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="effective-gem-quality-badge"]')).map(el => el.textContent?.trim() || '')`);
      if (!poe2Badges.includes('+5% → 25%') || !poe2Badges.includes('+10% → 30%')) {
        issues.push(`PoE 2 zh-TW Skills tab missing Spark (+5% → 25%) or Ghost Dance (+10% → 30%) badge, got: ${JSON.stringify(poe2Badges)}`);
      }
      await inspectFunctionalTab(cdp, `PoE 2 Skills Fox Idol zh-TW (${viewport.name})`, issues);

      await cdpClick(cdp, viewport, navButton('設定'), 'PoE 2 Config tab (zh-TW)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-player-chilled"]'))`, 'PoE 2 Self-Chill toggle');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-player-chilled"]')`, 'Toggle PoE 2 Player Chilled ON');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-player-self-chill"]'))`, 'PoE 2 ChilledSelf checkbox');
      const poe2After = await settledCalcSnapshot(cdp);
      const poe2HitRatio = (poe2After.hitDps || 0) / Math.max(1, poe2Before.hitDps || 1);
      if (Math.abs(poe2HitRatio - 1.3) > 0.02) {
        issues.push(`Expected PoE 2 Sierran default 30% Reverse-Chill to boost Hit DPS by ~1.30x, got ${poe2HitRatio.toFixed(3)}x (${poe2Before.hitDps} -> ${poe2After.hitDps})`);
      }
      await inspectFunctionalTab(cdp, `PoE 2 Config Self-Chill zh-TW (${viewport.name})`, issues);
      Object.assign(evidence, { poe2Badges, poe2HitRatio });
    }

    return evidence;
  });
}

async function verifyOffenceBreakdownProjectilesAndGloves(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const navButton = (label) =>
      `Array.from(document.querySelectorAll('nav button')).find((b) => (b.textContent || '').trim() === ${JSON.stringify(label)})`;

    const evidence = {};
    if (gameFilter !== 'poe2') {
      const tsXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="100" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" buildName="E2E: Tornado Shot 8L Gloves"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="2" nodes="50459,26067"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="21" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Spine
Spine Bow
Quality: 20
Implicits: 0
200% increased Physical Damage
Adds 30 to 60 Physical Damage
25% increased Critical Strike Chance
Bow Attacks fire 2 additional Arrows
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: RARE
Arrow Feather
Sharktooth Arrow Quiver
Quality: 0
Implicits: 1
Bow Attacks fire an additional Arrow
Bow Attacks fire an additional Arrow
    </Item>
    <Item id="3">
Rarity: RARE
Gale Crown
Hubris Circlet
Quality: 0
Implicits: 1
Tornado Shot fires 2 additional secondary Projectiles
    </Item>
    <Item id="4">
Rarity: RARE
Tempest Grip
Gripped Gloves
Quality: 20
Implicits: 1
Tornado Shot fires an additional secondary Projectile
Socketed Gems are Supported by Level 25 Faster Attacks Support
Socketed Gems are Supported by Level 25 Slower Projectiles Support
Socketed Gems are Supported by Level 25 Faster Projectiles Support
Socketed Attacks have +90% to Critical Strike Multiplier
Socketed Gems have 16% more Attack and Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
      <Slot name="Gloves" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="84"/>
      <Input name="enemyIsBoss" string="None"/>
      <Input name="enemyArmour" number="61989"/>
      <Input name="enemyEvasion" number="10143"/>
      <Input name="customMods" string="+2% to Critical Strike Chance&#10;1200% increased Critical Strike Chance&#10;20% chance to deal Double Damage"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`;
      const pobCode = deflateSync(Buffer.from(tsXml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

      // 1. Load in zh-CN and verify SidebarStats (Sheet vs Effective Crit, Accuracy, Projectiles + Secondary)
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${pobCode}` });
      await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      return document.documentElement?.lang === 'zh-CN' && s && !s.dataLoading && s.calcReady === true &&
        s.build.game === 'poe1' && !s.build.id.startsWith('sample-');
    })()`, 'Issue #9 PoE 1 TS 8L Gloves import (zh-CN)');
      const beforeSnap = await settledCalcSnapshot(cdp);

      // On mobile, SidebarStats is rendered inside the Stats tab or drawer; verify sidebar on desktop
      if (!viewport.mobile) {
        const sidebarCheck = await cdp.evaluate(`(() => {
        const crit = document.querySelector('[data-testid="sidebar-crit-chance-row"]')?.textContent || '';
        const hit = document.querySelector('[data-testid="sidebar-hit-chance-row"]')?.textContent || '';
        const proj = document.querySelector('[data-testid="sidebar-projectiles-row"]')?.textContent || '';
        const dd = document.querySelector('[data-testid="sidebar-double-damage-row"]')?.textContent || '';
        return { crit, hit, proj, dd };
      })()`);
        if (!sidebarCheck.crit.includes('面板 100%')) {
          issues.push(`Sidebar Crit row missing sheet crit sub-label "面板 100%", got: ${JSON.stringify(sidebarCheck.crit)}`);
        }
        if (!sidebarCheck.proj.includes('+6 次级')) {
          issues.push(`Sidebar Projectiles row missing "+6 次级", got: ${JSON.stringify(sidebarCheck.proj)}`);
        }
        if (!sidebarCheck.dd.includes('20.0%')) {
          issues.push(`Sidebar Double Damage row missing "20.0%", got: ${JSON.stringify(sidebarCheck.dd)}`);
        }
      }

      // 2. SkillsTab: verify 8-link Gloves built-in supports & localized socketed bonus chips
      await cdpClick(cdp, viewport, navButton('技能'), 'Skills tab (zh-CN)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="skill-group-pseudo-links"]'))`, 'Gloves pseudo-links panel');
      const skillsCheck = await cdp.evaluate(`(() => {
      const badge = document.querySelector('[data-testid="skill-group-item-supports-badge"]')?.textContent || '';
      const rows = Array.from(document.querySelectorAll('[data-testid="item-granted-support-row"]')).map(el => ({
        text: el.textContent || '',
        applied: el.getAttribute('data-applied'),
      }));
      const chips = Array.from(document.querySelectorAll('[data-testid="item-socketed-bonus-chip"]')).map(el => el.textContent || '');
      const panelText = document.querySelector('[data-testid="skill-group-pseudo-links"]')?.textContent || '';
      const partOptions = Array.from(document.querySelectorAll('[data-testid="socketed-gem-row"] select option')).map(el => el.textContent || '');
      return { badge, rows, chips, panelText, partOptions };
    })()`);
      if (!skillsCheck.badge.includes('+3')) {
        issues.push(`SkillsTab item supports badge expected +3, got: ${JSON.stringify(skillsCheck.badge)}`);
      }
      if (skillsCheck.rows.length !== 3 || !skillsCheck.rows.every((r) => r.applied === 'true')) {
        issues.push(`SkillsTab expected 3 active item-granted supports on Gloves, got: ${JSON.stringify(skillsCheck.rows)}`);
      }
      if (skillsCheck.chips.length < 2 || skillsCheck.panelText.includes('Gripped Gloves') || skillsCheck.panelText.includes('Socketed Gems have')) {
        issues.push(`SkillsTab Gloves pseudo-links leaked English or missed chips: ${JSON.stringify(skillsCheck)}`);
      }
      if (!skillsCheck.partOptions.some((t) => t.includes('单支投射物'))) {
        issues.push(`SkillsTab Tornado Shot part dropdown missing zh-CN label "单支投射物", got: ${JSON.stringify(skillsCheck.partOptions)}`);
      }
      await inspectFunctionalTab(cdp, `Issue #9 Skills Gloves 8L zh-CN (${viewport.name})`, issues);

      // On Desktop, also verify zero horizontal overflow at 1280x800 on SkillsTab
      if (!viewport.mobile) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await sleep(150);
        await inspectFunctionalTab(cdp, 'Issue #9 Skills Gloves 8L zh-CN (1280x800)', issues);
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
        await sleep(150);
      }

      // 3. CalcsTab: verify Offence Multiplier Summary, Projectile card, Gloves banner, and Offence Breakdown inspector
      await cdpClick(cdp, viewport, navButton('计算明细'), 'Calcs tab (zh-CN)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-offence-summary"]'))`, 'Calcs Offence Summary');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="breakdown-filter-offence"]')`, 'Filter Offence breakdowns');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="breakdown-row-offence"]').length >= 6`, 'Offence breakdown rows');
      // Click Base & Added Damage row first to ensure zero raw `[Physical]`..`[Chaos]` provenance leaks
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('基础与附加点伤'))`, 'Select Flat Damage breakdown row');
      await sleep(120);
      const flatSourcesText = await cdp.evaluate(`document.querySelector('main')?.textContent || ''`);
      if (/\[(Physical|Fire|Cold|Lightning|Chaos)\]/i.test(flatSourcesText)) {
        issues.push('CalcsTab zh-CN Base & Added Damage sources leaked raw English damage-type tag [Physical..Chaos]');
      }
      // Click Attack Speed row and verify Issue #12 Skill Base Attack Speed (80%) breakdown note & localized sources
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('攻击速度'))`, 'Select Attack Speed breakdown row');
      await waitForBrowser(cdp, `(document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '').includes('技能攻击速度效用 80%')`, 'Attack Speed 80% multiplier note (zh-CN)');
      const speedSourcesZh = await cdp.evaluate(`document.querySelector('[data-testid="breakdown-source-list"]')?.textContent || ''`);
      if (!speedSourcesZh.includes('武器基础攻速') || !speedSourcesZh.includes('技能攻击速度效用: 龙卷射击') || /Weapon Base APS|Skill Base Attack Speed/.test(speedSourcesZh)) {
        issues.push(`CalcsTab zh-CN Attack Speed sources missing localized 80% multiplier or leaked English: ${JSON.stringify(speedSourcesZh.slice(0, 220))}`);
      }
      // Click Critical Strike Chance row and verify sheet-vs-effective note
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('暴击几率'))`, 'Select Crit breakdown row');
      await waitForBrowser(cdp, `(document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '').includes('面板暴击 100.0%')`, 'Crit sheet-vs-effective note');
      const calcsCheck = await cdp.evaluate(`(() => {
      const projCard = document.querySelector('[data-testid="calcs-projectile-card"]')?.textContent || '';
      const banner = document.querySelector('[data-testid="calcs-item-supports-banner"]')?.textContent || '';
      const note = document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '';
      const offenceCount = document.querySelectorAll('[data-testid="breakdown-row-offence"]').length;
      return { projCard, banner, note, offenceCount };
    })()`);
      if (!calcsCheck.projCard.includes('6 次级')) {
        issues.push(`CalcsTab projectile card missing secondary count, got: ${JSON.stringify(calcsCheck.projCard)}`);
      }
      if (!calcsCheck.banner.includes('Lv.25')) {
        issues.push(`CalcsTab active item-supports banner missing Lv.25, got: ${JSON.stringify(calcsCheck.banner)}`);
      }
      await inspectFunctionalTab(cdp, `Issue #9 Calcs Offence Breakdowns zh-CN (${viewport.name})`, issues);
      if (!viewport.mobile) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await sleep(150);
        await inspectFunctionalTab(cdp, 'Issue #9 Calcs Offence Breakdowns zh-CN (1280x800)', issues);
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
        await sleep(150);
      }

      // 4. ConfigTab: verify Enemy Evasion input + mismatch banner + one-click reset raises Hit Chance & DPS
      await cdpClick(cdp, viewport, navButton('配置'), 'Config tab (zh-CN)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="reset-enemy-defences-btn"]'))`, 'Enemy defence mismatch reset button');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="reset-enemy-defences-btn"]')`, 'Reset Enemy Armour/Evasion to Normal Lv.84 preset');
      await waitForBrowser(cdp, `Number(document.querySelector('[data-testid="config-enemy-evasion-input"]')?.value) === 8120`, 'Enemy evasion updated to 8120');
      const afterReset = await settledCalcSnapshot(cdp);
      if (!((afterReset.hitDps || 0) > (beforeSnap.hitDps || 0))) {
        issues.push(`Expected resetting mismatched Pinnacle evasion (10143 -> 8120) to increase Hit DPS, got ${beforeSnap.hitDps} -> ${afterReset.hitDps}`);
      }
      await inspectFunctionalTab(cdp, `Issue #9 Config Enemy Evasion Reset zh-CN (${viewport.name})`, issues);

      // 5. Verify zh-TW and en locales on the same Issue #9 build
      for (const [lang, skillsNav, calcsNav, expectProjSub, expectCritNote, expectSpeedNote] of [
        ['zh-TW', '技能', '計算明細', '+6 次級', '面板暴擊 100.0%', '技能攻擊速度效用 80%'],
        ['en', 'Skills', 'Calcs', '+6 sec', 'Sheet Crit 100.0%', 'Skill Attack Speed 80%'],
      ]) {
        await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
        await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=${lang}#pob=${pobCode}` });
        await waitForBrowser(cdp, `(() => {
        const s = window.__WEBPOB_STATE__?.();
        return document.documentElement?.lang === '${lang}' && s && !s.dataLoading && s.calcReady === true &&
          s.build.game === 'poe1' && !s.build.id.startsWith('sample-');
      })()`, `Issue #9 PoE 1 TS 8L Gloves import (${lang})`);
        if (!viewport.mobile) {
          const sbProj = await cdp.evaluate(`document.querySelector('[data-testid="sidebar-projectiles-row"]')?.textContent || ''`);
          if (!sbProj.includes(expectProjSub)) {
            issues.push(`Sidebar Projectiles (${lang}) missing "${expectProjSub}", got: ${JSON.stringify(sbProj)}`);
          }
        }
        await cdpClick(cdp, viewport, navButton(skillsNav), `Skills tab (${lang})`);
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="skill-group-pseudo-links"]'))`, `Gloves pseudo-links (${lang})`);
        await inspectFunctionalTab(cdp, `Issue #9 Skills (${lang}, ${viewport.name})`, issues);

        await cdpClick(cdp, viewport, navButton(calcsNav), `Calcs tab (${lang})`);
        await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-offence-summary"]'))`, `Calcs Offence Summary (${lang})`);
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="breakdown-filter-offence"]')`, `Filter Offence breakdowns (${lang})`);
        await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => /(攻擊速度|Attack Speed)/.test(el.textContent || ''))`, `Select Attack Speed breakdown (${lang})`);
        await waitForBrowser(cdp, `(document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '').includes(${JSON.stringify(expectSpeedNote)})`, `Attack Speed 80% multiplier note (${lang})`);
        await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => /(暴擊機率|Critical Strike Chance)/.test(el.textContent || ''))`, `Select Crit breakdown (${lang})`);
        await waitForBrowser(cdp, `(document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '').includes(${JSON.stringify(expectCritNote)})`, `Crit sheet-vs-effective note (${lang})`);
        await inspectFunctionalTab(cdp, `Issue #9 Calcs (${lang}, ${viewport.name})`, issues);
      }
      Object.assign(evidence, {
        beforeHitDps: beforeSnap.hitDps,
        afterResetHitDps: afterReset.hitDps,
        offenceRows: calcsCheck.offenceCount,
      });
    }

    if (gameFilter !== 'poe1') {
      // 6. Verify PoE 2 offence breakdowns & zero false Sheet×Hit crit gap on a PoE 2 Lucky-crit spell
      const poe2SpellXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes=""/></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Spark">
        <Gem gemId="poe2_spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLightningResist" number="15"/>
      <Input name="customMods" string="Your Critical Hit Chance is Lucky&#10;Damage Penetrates 30% Lightning Resistance"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`;
      const poe2Code = deflateSync(Buffer.from(poe2SpellXml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${poe2Code}` });
      await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      return document.documentElement?.lang === 'zh-CN' && s && !s.dataLoading && s.calcReady === true &&
        s.build.game === 'poe2' && !s.build.id.startsWith('sample-');
    })()`, 'Issue #9 PoE 2 Lucky-crit Spell import (zh-CN)');
      await cdpClick(cdp, viewport, navButton('计算明细'), 'PoE 2 Calcs tab (zh-CN)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-offence-summary"]'))`, 'PoE 2 Calcs Offence Summary');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="breakdown-filter-offence"]')`, 'PoE 2 Filter Offence breakdowns');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="breakdown-row-offence"]').length >= 5`, 'PoE 2 Offence breakdown rows');
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('暴击几率'))`, 'PoE 2 Select Crit breakdown row');
      await sleep(120);
      const poe2CritNote = await cdp.evaluate(`document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || ''`);
      if (poe2CritNote.includes('面板暴击')) {
        issues.push(`PoE 2 100%-hit Lucky Spell falsely displayed Sheet×Hit note: ${JSON.stringify(poe2CritNote)}`);
      }
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('穿透与减抗'))`, 'PoE 2 Select Lightning Pen breakdown row');
      await waitForBrowser(cdp, `(document.querySelector('[data-testid="breakdown-selected-note"]')?.textContent || '').includes('最终抗性 0%')`, 'PoE 2 pen floor 0% note');
      await inspectFunctionalTab(cdp, `Issue #9 PoE 2 Calcs Offence Breakdowns (${viewport.name})`, issues);
    }

    return evidence;
  });
}

async function verifyIssue10SpectreBuffsAndDamageSources(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const poe1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Issue10 Spectre Buffs + Damage Sources"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,36634">
      <Sockets>
        <Socket nodeId="36634" itemId="3"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemWeaponElementalDamage" skillId="SupportWeaponElementalDamage" nameSpec="Elemental Damage with Attacks" level="20" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" slot="Boots" label="Spectres + AG">
        <Gem gemId="Metadata/Items/Gems/SkillGemRaiseSpectre" skillId="RaiseSpectre" nameSpec="Raise Spectre" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemAnimateArmour" skillId="AnimateArmour" nameSpec="Animate Guardian" level="20" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" slot="Helmet" label="Hatred">
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Item
Spine Bow
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: RARE
Item
Slink Gloves
Quality: 0
Implicits: 1
35% of Physical Damage Converted to Cold Damage
Adds 10 to 20 Cold Damage to Attacks
    </Item>
    <Item id="3">
Rarity: UNIQUE
Watcher's Eye
Prismatic Jewel
Implicits: 0
15% increased Attack Speed while affected by Precision
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`;
    const pobCode = deflateSync(Buffer.from(poe1Xml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    const navButton = (label) =>
      `Array.from(document.querySelectorAll('nav button')).find(b => b.textContent.includes(${JSON.stringify(label)}))`;

    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${pobCode}` });
    await waitForBrowser(cdp, `(() => {
      const s = window.__WEBPOB_STATE__?.();
      return document.documentElement?.lang === 'zh-CN' && s && !s.dataLoading && s.calcReady === true &&
        s.build.game === 'poe1' && !s.build.id.startsWith('sample-');
    })()`, 'Issue #10 PoE 1 Spectre build import (zh-CN)');
    const readFullSnap = async () => {
      const snap = await settledCalcSnapshot(cdp);
      const extra = await cdp.evaluate(`(() => {
        const s = window.__WEBPOB_STATE__?.();
        return {
          lifeRegen: s?.calc?.lifeRegen ?? 0,
          accuracyRating: s?.calc?.accuracyRating ?? 0,
          critMultiplier: s?.calc?.critMultiplier ?? 0,
          speed: s?.calc?.speed ?? 0,
          effectiveHitPool: s?.calc?.effectiveHitPool ?? 0,
        };
      })()`);
      return { ...snap, ...extra };
    };
    const baseSnap = await readFullSnap();

    // 1. SkillsTab: toggle BOTH Perfect Naval Officer + Perfect Warlord on a single Raise Spectre gem
    await cdpClick(cdp, viewport, navButton('技能'), 'Skills tab (zh-CN)');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="skills-spectre-buffs-panel"]'))`, 'Skills Spectre Buffs panel');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-spectre-buffs-panel"] [data-spectre-key="admiralhigh_"]')`, 'Toggle Perfect Naval Officer ON');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-spectre-buffs-panel"] [data-spectre-key="oakhigh"]')`, 'Toggle Perfect Warlord ON');
    await waitForBrowser(cdp, `(document.querySelector('[data-testid="skills-spectre-buffs-panel"] [data-testid="spectre-buffs-active-count"]')?.textContent || '').includes('2 个已启用')`, '2 active spectres badge');
    const bothSnap = await readFullSnap();
    if (!((bothSnap.totalDps || 0) > (baseSnap.totalDps || 0) * 1.1)) {
      issues.push(`Expected Perfect Naval Officer + Warlord to raise DPS >10%, got ${baseSnap.totalDps} -> ${bothSnap.totalDps}`);
    }
    if (!((bothSnap.accuracyRating || 0) - (baseSnap.accuracyRating || 0) >= 380)) {
      issues.push(`Expected Perfect Naval Officer Precision to add +385 Accuracy, got ${baseSnap.accuracyRating} -> ${bothSnap.accuracyRating}`);
    }
    if (!((bothSnap.lifeRegen || 0) - (baseSnap.lifeRegen || 0) >= 50)) {
      issues.push(`Expected Perfect Warlord Vitality to add ~56.2 LifeRegen/s, got ${baseSnap.lifeRegen} -> ${bothSnap.lifeRegen}`);
    }
    // 1b. Issue #11: Animate Guardian Gear & Buffs in SkillsTab (Kingmaker + Green Crown of the Tyrant + Legacy of Fury)
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="skills-ag-buffs-panel"]'))`, 'Skills Animate Guardian panel');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-ag-buffs-panel"] [data-ag-preset-id="kingmaker"]')`, 'Toggle AG Kingmaker ON');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-ag-buffs-panel"] [data-ag-preset-id="crown_of_the_tyrant_green"]')`, 'Toggle AG Crown of the Tyrant Green ON');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="skills-ag-buffs-panel"] [data-ag-preset-id="legacy_of_fury"]')`, 'Toggle AG Legacy of Fury ON');
    await waitForBrowser(cdp, `(document.querySelector('[data-testid="skills-ag-buffs-panel"] [data-testid="ag-buffs-active-count"]')?.textContent || '').includes('3 件生效')`, '3 AG items active badge');
    const withAgSnap = await readFullSnap();
    if (!((withAgSnap.critMultiplier || 0) - (bothSnap.critMultiplier || 0) >= 50)) {
      issues.push(`Expected AG Kingmaker to add +50% Crit Multi, got ${bothSnap.critMultiplier} -> ${withAgSnap.critMultiplier}`);
    }
    if (!((withAgSnap.totalDps || 0) > (bothSnap.totalDps || 0) * 1.35)) {
      issues.push(`Expected AG Kingmaker + Crown of the Tyrant + Legacy of Fury to raise DPS >35%, got ${bothSnap.totalDps} -> ${withAgSnap.totalDps}`);
    }
    if (!((withAgSnap.effectiveHitPool || 0) > (bothSnap.effectiveHitPool || 0) * 1.08)) {
      issues.push(`Expected AG Kingmaker +10 Fortification to raise EHP >8%, got ${bothSnap.effectiveHitPool} -> ${withAgSnap.effectiveHitPool}`);
    }
    await inspectFunctionalTab(cdp, `Issue #10/#11 Skills Spectre + AG Toggles zh-CN (${viewport.name})`, issues);

    // 2. ConfigTab: verify independent per-Spectre toggle OFF (turn off Naval Officer, keep Warlord) + AG panel present
    await cdpClick(cdp, viewport, navButton('配置'), 'Config tab (zh-CN)');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-spectre-buffs-panel"]'))`, 'Config Spectre Buffs panel');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-ag-buffs-panel"]'))`, 'Config Animate Guardian panel');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-spectre-buffs-panel"] [data-spectre-key="admiralhigh_"]')`, 'Toggle Perfect Naval Officer OFF in Config');
    await waitForBrowser(cdp, `(document.querySelector('[data-testid="config-spectre-buffs-panel"] [data-testid="spectre-buffs-active-count"]')?.textContent || '').includes('1 个已启用')`, '1 active spectre badge');
    const warlordOnlySnap = await readFullSnap();
    if (!((warlordOnlySnap.totalDps || 0) < (withAgSnap.totalDps || 0) * 0.94)) {
      issues.push(`Expected turning OFF Perfect Naval Officer to drop DPS from ${withAgSnap.totalDps}, got ${warlordOnlySnap.totalDps}`);
    }
    if (!((warlordOnlySnap.lifeRegen || 0) - (baseSnap.lifeRegen || 0) >= 50)) {
      issues.push(`Expected Perfect Warlord to remain active after toggling OFF Naval Officer, got regen ${warlordOnlySnap.lifeRegen}`);
    }
    // Turn Perfect Naval Officer back ON for Calcs verification
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="config-spectre-buffs-panel"] [data-spectre-key="admiralhigh_"]')`, 'Re-enable Perfect Naval Officer');
    await waitForBrowser(cdp, `(document.querySelector('[data-testid="config-spectre-buffs-panel"] [data-testid="spectre-buffs-active-count"]')?.textContent || '').includes('2 个已启用')`, '2 active spectres restored');
    await inspectFunctionalTab(cdp, `Issue #10/#11 Config Spectre + AG Toggles zh-CN (${viewport.name})`, issues);

    // 3. CalcsTab: verify localized Base & Added Damage (Weapon base), Conversion & Gain as Extra, Accuracy (Spectre Precision), Life Regen (Spectre Vitality)
    await cdpClick(cdp, viewport, navButton('计算明细'), 'Calcs tab (zh-CN)');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-source-inspector"]'))`, 'Calcs source inspector');
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('基础与附加点伤'))`, 'Select Base & Added Damage');
    await sleep(120);
    const baseDmgText = await cdp.evaluate(`document.querySelector('[data-testid="calcs-source-inspector"]')?.textContent || ''`);
    if (!baseDmgText.includes('脊弓') || /\[(Physical|Fire|Cold|Lightning|Chaos)\]/i.test(baseDmgText)) {
      issues.push(`Base & Added Damage sources missing localized weapon "脊弓" or leaked EN tag: ${baseDmgText.slice(0, 260)}`);
    }
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('伤害转换与额外附加'))`, 'Select Conversion & Gain as Extra');
    await sleep(120);
    const convText = await cdp.evaluate(`document.querySelector('[data-testid="calcs-source-inspector"]')?.textContent || ''`);
    if (!convText.includes('物理转冰霜') || !convText.includes('憎恨')) {
      issues.push(`Conversion & Gain as Extra missing localized 物理转冰霜 / 憎恨: ${convText.slice(0, 260)}`);
    }
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('命中值'))`, 'Select Accuracy Rating');
    await sleep(120);
    const accText = await cdp.evaluate(`document.querySelector('[data-testid="calcs-source-inspector"]')?.textContent || ''`);
    if (!accText.includes('完美海军军官')) {
      issues.push(`Accuracy sources missing localized 完美海军军官: ${accText.slice(0, 260)}`);
    }
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-offence"]')).find(el => (el.textContent || '').includes('暴击伤害加成'))`, 'Select Crit Multiplier');
    await sleep(120);
    const critMultiText = await cdp.evaluate(`document.querySelector('[data-testid="calcs-source-inspector"]')?.textContent || ''`);
    if (!critMultiText.includes('幻化守卫: 王者之刃')) {
      issues.push(`Crit Multiplier sources missing localized 幻化守卫: 王者之刃: ${critMultiText.slice(0, 260)}`);
    }
    await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('[data-testid="breakdown-row-defence"]')).find(el => (el.textContent || '').includes('每秒生命回复'))`, 'Select Life Regeneration');
    await sleep(120);
    const regenText = await cdp.evaluate(`document.querySelector('[data-testid="calcs-source-inspector"]')?.textContent || ''`);
    if (!regenText.includes('完美督军')) {
      issues.push(`Life Regeneration sources missing localized 完美督军: ${regenText.slice(0, 260)}`);
    }
    await inspectFunctionalTab(cdp, `Issue #10 Calcs Damage Sources zh-CN (${viewport.name})`, issues);
    if (!viewport.mobile) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(150);
      await inspectFunctionalTab(cdp, 'Issue #10 Calcs Damage Sources zh-CN (1280x800)', issues);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      await sleep(150);
    }

    return {
      baseDps: baseSnap.totalDps,
      bothDps: bothSnap.totalDps,
      regenGain: (bothSnap.lifeRegen || 0) - (baseSnap.lifeRegen || 0),
    };
  });
}

async function verifyIssue13CharacterImportGuidance(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const panel = '[data-testid="character-import-panel"]';
    const json = '[data-testid="character-import-json"]';
    const account = "document.querySelector('[data-testid=character-import-account]')";
    const character = "document.querySelector('[data-testid=character-import-name]')";
    const fetchButton = "document.querySelector('[data-testid=character-import-fetch]')";
    const switchGame = async (label, game) => {
      await setMobileMenu(cdp, viewport, true);
      await cdpClick(cdp, viewport, `Array.from(document.querySelectorAll('header button')).find(button =>
        button.textContent.trim() === '${label}' && button.getClientRects().length)`, `Switch to ${label}`);
      await setMobileMenu(cdp, viewport, false);
      await waitForBrowser(cdp, `window.__WEBPOB_STATE__?.().build.game === '${game}'`, `${label} mode`);
    };
    const selectImportTab = async (label) => {
      await cdpClick(cdp, viewport, navButton(label), label);
      await waitForBrowser(cdp, `Boolean(document.querySelector('${panel}'))`, 'character import panel');
    };
    const verifyPoe2Controls = async (context) => {
      const hasPoe1Controls = await cdp.evaluate(`Boolean(${account} || ${character} || ${fetchButton} ||
        document.querySelector('${panel} a[href*="/character-window/"]'))`);
      if (hasPoe1Controls) issues.push(`${context}: found legacy PoE 1 fetch controls or links`);
    };

    const localeChecks = [
      ['zh-CN', '导入 / 导出', '国际服', '降临助手', '在线拉取角色', '前往上方粘贴 PoB 码 / 分享链接'],
      ['zh-TW', '匯入 / 匯出', '國際服', '降臨助手', '線上擷取角色', '前往上方貼上 PoB 碼 / 分享連結'],
    ];
    for (const [locale, importTab, international, wegame, fetchLabel, focusLabel] of localeChecks) {
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await navigateToSample(cdp, locale, gameFilter);
      await waitForBrowser(cdp, `document.documentElement?.lang === '${locale}' && Boolean(${navButton(importTab)})`, `${locale} app`);
      const context = `Issue #13 ${locale} ${viewport.name}`;
      if (gameFilter !== 'poe1') {
        if (gameFilter === 'all') await switchGame('PoE 2', 'poe2');
        await selectImportTab(importTab);

        const pc = await inspectFunctionalTab(cdp, `${context} PoE 2 International`, issues);
        for (const phrase of [international, 'OAuth 2.1', '/character-window/*', 'pobb.in', 'Copy PoB code', 'poe_api_response.json']) {
          if (!pc.text.includes(phrase)) issues.push(`${context}: missing International guidance for ${phrase}`);
        }
        await verifyPoe2Controls(context);
        await cdpClick(cdp, viewport, `document.querySelector('${json} summary')`, 'Open PoE 2 JSON import');
        const oauthJson = await cdp.evaluate(`(() => {
        const details = document.querySelector('${json}');
        return details.open &&
          details.querySelectorAll('textarea').length === 1 &&
          details.querySelector('label')?.innerText.includes('api.pathofexile.com/character/poe2/<name>');
      })()`);
        if (!oauthJson) issues.push(`${context}: missing single PoE 2 OAuth JSON field`);
        await inspectFunctionalTab(cdp, `${context} PoE 2 OAuth JSON`, issues);

        await cdpClick(cdp, viewport, `document.querySelector('${panel} button[aria-pressed="false"]')`, 'Switch to Tencent CN');
        const cn = await inspectFunctionalTab(cdp, `${context} PoE 2 Tencent CN`, issues);
        if (!cn.text.includes(`WeGame ${wegame}`)) issues.push(`${context}: missing Tencent WeGame guidance`);
        await verifyPoe2Controls(context);
        await cdpClick(cdp, viewport, mainButton(focusLabel), 'Focus the main build import box');
        await waitForBrowser(cdp, `document.activeElement?.dataset.testid === 'main-build-import-input'`, 'focused main build import box');
      }

      if (gameFilter !== 'poe2') {
        if (gameFilter === 'all') await switchGame('PoE 1', 'poe1');
        await selectImportTab(importTab);
        await waitForBrowser(cdp, `Boolean(${account}?.getClientRects().length && ${character}?.getClientRects().length &&
        ${fetchButton}?.getClientRects().length && ${fetchButton}.textContent.trim() === '${fetchLabel}')`, 'PoE 1 character fetch fields and button');
        await fillControl(cdp, account, 'ExampleAccount#0000');
        await fillControl(cdp, character, 'ExampleCharacter');
        await waitForBrowser(cdp, `!${fetchButton}.disabled`, 'enabled PoE 1 character fetch');
        if (!(await cdp.evaluate(`document.querySelector('${json}').open`))) {
          await cdpClick(cdp, viewport, `document.querySelector('${json} summary')`, 'Open PoE 1 JSON import');
        }
        const hasLegacyJson = await cdp.evaluate(`(() => {
        const details = document.querySelector('${json}');
        return details.open && details.querySelectorAll('textarea').length === 2 &&
          ['get-passive-skills', 'get-items'].every(endpoint =>
            details.querySelector('a[href*="/character-window/' + endpoint + '"]'));
      })()`);
        if (!hasLegacyJson) issues.push(`${context}: missing PoE 1 JSON fields or official links`);
        await inspectFunctionalTab(cdp, `${context} PoE 1 online and direct JSON import`, issues);
      }
    }
  });
}

async function verifyIssue15EquipmentPaperdollIcons(port, viewport, builds, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const buildIds = { poe1: 'poe1-hierophant-spark-nova', poe2: 'poe2-stormweaver-spark' };
    const scenarios = [
      { game: 'poe2', locale: 'zh-TW', itemsTab: '裝備', pickSlot: 'Charm 1' },
      { game: 'poe2', locale: 'zh-CN', itemsTab: '装备', pickSlot: 'Flask 1' },
      { game: 'poe1', locale: 'en', itemsTab: 'Items', pickSlot: 'Belt' },
    ];

    for (const sc of scenarios.filter(sc => gameFilter === 'all' || sc.game === gameFilter)) {
      const buildId = buildIds[sc.game];
      const entry = builds.find(build => build.id === buildId);
      if (!entry) throw new Error(`Missing equipment paperdoll fixture: ${buildId}`);
      const ctx = `Issue #15 ${sc.game} ${sc.locale} ${viewport.name}`;
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', {
        url: `${BASE_URL}/?lang=${sc.locale}#pob=${entry.pobCode.trim()}`,
      });
      await waitForBrowser(
        cdp,
        `(() => {
          const s = window.__WEBPOB_STATE__?.();
          return document.documentElement?.lang === '${sc.locale}' &&
            s && !s.dataLoading && s.calcReady === true &&
            s.build?.game === '${sc.game}' &&
            !['sample-poe1-arc', 'sample-poe2-spark'].includes(s.build?.id || '');
        })()`,
        `${ctx} build loaded`,
      );

      // 1. Check BuildOverview key equipment icons & zero overflow
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="nav-overview"]')`, `${ctx} Overview tab`);
      await waitForBrowser(
        cdp,
        `document.querySelectorAll('main [data-testid="item-icon"][data-icon-state="artwork"]').length >= 4`,
        `${ctx} BuildOverview artwork icons`,
      );
      await inspectFunctionalTab(cdp, `${ctx} BuildOverview`, issues);

      // 2. Navigate to Items tab & verify poe.ninja-style EquipmentPaperdoll + Unique vs Base artwork
      await cdpClick(cdp, viewport, navButton(sc.itemsTab), `${ctx} Items tab`);
      await waitForBrowser(
        cdp,
        `(() => {
          const pd = document.querySelector('[data-testid="equipment-paperdoll"]');
          if (!pd) return false;
          const artworks = pd.querySelectorAll('[data-testid="item-icon"][data-icon-state="artwork"]');
          return artworks.length >= 6;
        })()`,
        `${ctx} EquipmentPaperdoll artwork loaded`,
      );

      const iconAudit = await cdp.evaluate(`(() => {
        const pd = document.querySelector('[data-testid="equipment-paperdoll"]');
        const allIcons = Array.from(document.querySelectorAll('main [data-testid="item-icon"]'));
        const pdIcons = pd ? Array.from(pd.querySelectorAll('[data-testid="item-icon"]')) : [];
        return {
          totalIcons: allIcons.length,
          brokenImgs: allIcons.filter((el) => el.querySelector('img')).length,
          pdArtwork: pdIcons.filter((el) => el.dataset.iconState === 'artwork').length,
          pdUniqueMatch: pdIcons.filter((el) => el.dataset.iconMatch === 'unique').length,
          pdBaseMatch: pdIcons.filter((el) => el.dataset.iconMatch === 'base').length,
          hasCharm1: Boolean(pd?.querySelector('[data-testid="paperdoll-slot-Charm 1"]')),
          hasFlask5: Boolean(pd?.querySelector('[data-testid="paperdoll-slot-Flask 5"]')),
        };
      })()`);

      if (iconAudit.brokenImgs !== 0) {
        issues.push(`${ctx}: unexpected <img> inside ItemIcon (${iconAudit.brokenImgs})`);
      }
      if (iconAudit.pdUniqueMatch < 1) {
        issues.push(`${ctx}: expected >=1 unique-specific artwork match in paperdoll, got ${iconAudit.pdUniqueMatch}`);
      }
      if (iconAudit.pdBaseMatch < 2) {
        issues.push(`${ctx}: expected >=2 base-type artwork matches in paperdoll, got ${iconAudit.pdBaseMatch}`);
      }
      if (sc.game === 'poe2' && !iconAudit.hasCharm1) {
        issues.push(`${ctx}: missing PoE 2 Charm 1 slot in paperdoll`);
      }
      if (sc.game === 'poe1' && !iconAudit.hasFlask5) {
        issues.push(`${ctx}: missing PoE 1 Flask 5 slot in paperdoll`);
      }

      // 3. Click paperdoll cell -> verify slot selection syncs with ItemsTab
      await cdpClick(
        cdp,
        viewport,
        `document.querySelector('[data-testid="paperdoll-slot-${sc.pickSlot}"]')`,
        `${ctx} select ${sc.pickSlot} on paperdoll`,
      );
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="paperdoll-slot-${sc.pickSlot}"]')?.getAttribute('aria-pressed') === 'true' &&
         document.querySelector('[data-testid="equipment-slot-${sc.pickSlot}"]')?.classList.contains('ring-1')`,
        `${ctx} paperdoll selection synced to ${sc.pickSlot}`,
      );

      // 4. PoE 2 Weapon Set II toggle + collapse/expand toggle
      if (sc.game === 'poe2' && sc.locale === 'zh-TW') {
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="paperdoll-weapon-set-2"]')`,
          `${ctx} switch to Weapon Set II`,
        );
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="paperdoll-slot-Weapon 1 Swap"]'))`,
          `${ctx} Weapon 1 Swap shown on paperdoll`,
        );
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="paperdoll-weapon-set-1"]')`,
          `${ctx} switch back to Weapon Set I`,
        );
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="paperdoll-slot-Weapon 1"]'))`,
          `${ctx} Weapon 1 restored on paperdoll`,
        );

        // Collapse & re-expand paperdoll
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="paperdoll-collapse-toggle"]')`,
          `${ctx} collapse paperdoll`,
        );
        await waitForBrowser(
          cdp,
          `!document.querySelector('[data-testid="paperdoll-slot-Weapon 1"]')`,
          `${ctx} paperdoll collapsed`,
        );
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="paperdoll-collapse-toggle"]')`,
          `${ctx} expand paperdoll`,
        );
        await waitForBrowser(
          cdp,
          `Boolean(document.querySelector('[data-testid="paperdoll-slot-Weapon 1"]'))`,
          `${ctx} paperdoll re-expanded`,
        );

        // Open GearSummaryDrawer & verify item icons + zero overflow
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="gear-summary-open"]')`,
          `${ctx} open GearSummaryDrawer`,
        );
        await waitForBrowser(
          cdp,
          `document.querySelectorAll('[role="dialog"] [data-testid="item-icon"]').length >= 8`,
          `${ctx} GearSummaryDrawer item icons rendered`,
        );
        await inspectFunctionalTab(cdp, `${ctx} GearSummaryDrawer`, issues);
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });

        // Open ItemCompareModal & verify Equipped + Candidate preview icons + zero overflow
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="equipment-compare-active"]')`,
          `${ctx} open ItemCompareModal`,
        );
        await waitForBrowser(
          cdp,
          `document.querySelectorAll('[data-testid="item-compare-modal"] [data-testid="item-icon"]').length >= 2`,
          `${ctx} ItemCompareModal item icons rendered`,
        );
        await inspectFunctionalTab(cdp, `${ctx} ItemCompareModal`, issues);
        await cdpClick(
          cdp,
          viewport,
          `document.querySelector('[data-testid="candidate-close"]')`,
          `${ctx} close ItemCompareModal`,
        );
      }

      await inspectFunctionalTab(cdp, `${ctx} ItemsTab`, issues);
    }
  });
}

async function verifyPoe2WeaponSet3(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const state = 'window.__WEBPOB_STATE__()';
    const persisted = "JSON.parse(localStorage.getItem('webpob_state_v1')).build";
    const control = id => visible(`[data-testid="${id}"]`);
    const assert = (condition, message) => { if (!condition) throw new Error(message); };
    const ready = `typeof window.__WEBPOB_STATE__ === 'function' && ${state}.calcReady && !${state}.dataLoading`;
    const xml = weaponSet3FixtureXml();
    const code = deflateSync(Buffer.from(xml)).toString('base64url');
    const coldImport = async (hash, expectedSet = 3, expectedNodeCount = 1) => {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await waitForBrowser(cdp, "location.href === 'about:blank'", 'fresh Weapon Set III document');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=en${hash}` });
      await waitForBrowser(cdp, `${ready} && ${state}.build.game === 'poe2' &&
        ${state}.build.classId === 'Duelist' && ${state}.build.ascendancyId === 'Master at Arms' &&
        ${state}.build.activeWeaponSet === ${expectedSet} && ${state}.build.hasThirdWeaponSet === true &&
        ${state}.build.weaponSet3NodeCount === ${expectedNodeCount} && ${state}.calc.totalDps > 0 &&
        (JSON.parse(localStorage.getItem('webpob_state_v1'))?.build?.tree?.weaponSet3NodeIds?.length ?? -1) === ${expectedNodeCount}`,
        `cold import activates Manifold Master Set ${expectedSet}`);
    };
    const snapshot = () => cdp.evaluate(`(() => {
      const build = ${persisted}, calc = ${state}.calc;
      const slots = ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'];
      const weapons = Object.fromEntries(slots.map(slot => {
        const w = build.items[build.equipped[slot]];
        return [slot, w ? { name: w.name, baseName: w.baseName, weaponStats: w.weaponStats, explicits: w.explicits } : null];
      }));
      const sortNums = arr => [...(arr || [])].sort((a, b) => a - b);
      const skills = build.skills.map(group => ({
        label: group.label,
        main: build.mainSkillGroupId === group.id,
        enabled: group.enabled,
        weaponSets: sortNums(group.weaponSets),
        gems: group.gems.map(gem => ({ gemId: gem.gemId, level: gem.level, quality: gem.quality, enabled: gem.enabled })),
      }));
      const itemSets = (build.itemSets || []).map(setSpec => ({
        title: setSpec.title,
        weaponSet: setSpec.weaponSet,
        rawWeaponSet: setSpec.rawWeaponSet ?? null,
        slots: Object.keys(setSpec.equipped || {}).sort(),
      }));
      return {
        activeWeaponSet: build.activeWeaponSet,
        tree: {
          allocated: sortNums(build.tree.allocatedNodeIds),
          ws1: sortNums(build.tree.weaponSet1NodeIds),
          ws2: sortNums(build.tree.weaponSet2NodeIds),
          ws3: sortNums(build.tree.weaponSet3NodeIds),
        },
        weapons,
        skills,
        itemSets,
        dps: calc.totalDps,
        life: calc.life,
      };
    })()`);
    const points = async () => {
      await cdpClick(cdp, viewport, navButton('Tree'), 'Set III tree');
      await waitForBrowser(cdp, `Boolean(${control(viewport.mobile ? 'poe2-mobile-strip-points-set3' : 'poe2-points-set3')})`, 'visible Set III points pill');
      await inspectFunctionalTab(cdp, 'Set III tree', issues);
      if (viewport.mobile) {
        await setTreeToolsOpen(cdp, viewport, true);
        await waitForBrowser(cdp, `Boolean(${control('poe2-mobile-drawer-points-set3')})`, 'visible Set III drawer pill');
        await inspectFunctionalTab(cdp, 'Set III tools drawer', issues);
        await setTreeToolsOpen(cdp, viewport, false);
      }
    };
    const items = async () => {
      await cdpClick(cdp, viewport, navButton('Items'), 'Set III Items');
      await waitForBrowser(cdp, `Boolean(${control('paperdoll-weapon-set-3')}) && Boolean(${control('paperdoll-slot-Weapon 1 Set 3')})`, 'Set III paperdoll and weapon slot');
      await inspectFunctionalTab(cdp, 'Set III paperdoll', issues);
    };
    const switchSet = async set => {
      await setMobileMenu(cdp, viewport, true);
      await cdpClick(cdp, viewport, control(`${viewport.mobile ? 'mobile' : 'topbar'}-weapon-set-${set}`), `Switch to Weapon Set ${set}`);
      await setMobileMenu(cdp, viewport, false);
      await waitForBrowser(cdp, `${ready} && ${state}.build.activeWeaponSet === ${set}`, `Weapon Set ${set} calculation`);
    };
    const exportShareHash = async label => {
      const oldHash = await cdp.evaluate('location.hash');
      return withClipboardLock(cdp, async () => {
        await cdpClick(cdp, viewport, visible('header button[title^="Copy Shareable URL"]'), label);
        return waitForBrowser(cdp, `location.hash.startsWith('#pob=') && location.hash !== ${JSON.stringify(oldHash)} ? location.hash : null`, `${label} updated hash`);
      });
    };
    const setMainSkillByLabel = async skillLabel => {
      await cdpClick(cdp, viewport, navButton('Skills'), 'Open Skills tab');
      const cardBtnExpr = `(() => {
        const inputs = Array.from(document.querySelectorAll('main input'));
        const inp = inputs.find(el => el.value === ${JSON.stringify(skillLabel)});
        if (!inp) return null;
        let card = inp.parentElement;
        while (card && card !== document.body) {
          const btn = Array.from(card.querySelectorAll('button')).find(b => /Set Main|Main Skill/i.test((b.textContent || '').trim()));
          if (btn) return btn;
          card = card.parentElement;
        }
        return null;
      })()`;
      await waitForBrowser(cdp, `Boolean(${cardBtnExpr})`, `Find Set Main button for ${skillLabel}`);
      await cdpClick(cdp, viewport, cardBtnExpr, `Select ${skillLabel} as Main Skill`);
    };

    // 1. Cold import on Set III + BEFORE-switch lossless export & cold re-import (F3)
    await coldImport(`#pob=${code}`, 3, 1);
    const initial = await snapshot();
    const mainSkill = initial.skills.find(s => s.label === 'Main Sword');
    const set3OnlySkill = initial.skills.find(s => s.label === 'Set III Exclusive');
    const set1OnlySkill = initial.skills.find(s => s.label === 'Set I Exclusive');
    assert(mainSkill?.main && mainSkill.weaponSets.join(',') === '1,2,3', 'Imported main skill must stay enabled across all three sets');
    assert(set3OnlySkill?.weaponSets.join(',') === '3' && set3OnlySkill.gems.length === 1, 'Imported Set III exclusive skill must retain its gem and [3] mask');
    assert(set1OnlySkill?.weaponSets.join(',') === '1' && set1OnlySkill.gems.length === 1, 'Imported Set I exclusive skill must retain its gem and [1] mask');
    assert(initial.weapons['Weapon 1'] && initial.weapons['Weapon 1 Swap'] && initial.weapons['Weapon 1 Set 3'] && initial.tree.ws3.length === 1,
      'Imported build must retain all three weapon slots and Set III passive');

    const beforeSwitchHash = await exportShareHash('Export Set III before switching');
    const beforeSwitchXml = inflateSync(Buffer.from(decodeURIComponent(beforeSwitchHash.slice(5)), 'base64url')).toString('utf8');
    assert(/weaponSet="3"/.test(beforeSwitchXml) && /<WeaponSet3\b[^>]*nodes="59915"/.test(beforeSwitchXml), 'Before-switch export must encode Set III and its passive');
    assert(/set1="false" set2="false" set3="true"/.test(beforeSwitchXml) && /Weapon 1 Set 3/.test(beforeSwitchXml), 'Before-switch export must encode Set III exclusive skill and weapon');
    await coldImport(beforeSwitchHash, 3, 1);
    const restoredBeforeSwitch = await snapshot();
    assert(JSON.stringify(restoredBeforeSwitch) === JSON.stringify(initial),
      `Before-switch share round-trip changed Set III state: initial=${JSON.stringify(initial)} restored=${JSON.stringify(restoredBeforeSwitch)}`);

    // 2. Identical no-passive control across ALL THREE sets (proves positive Set III gain AND exact Set I & II passive isolation — F2)
    const noPassiveCode = deflateSync(Buffer.from(xml.replace('<WeaponSet3 nodes="59915"/>', '<WeaponSet3 nodes=""/>'))).toString('base64url');
    await coldImport(`#pob=${noPassiveCode}`, 3, 0);
    const noPassiveSet3 = await snapshot();
    assert(noPassiveSet3.dps < initial.dps, 'Set III exclusive Attack Damage passive must increase Set III DPS');
    await switchSet(1);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps < ${noPassiveSet3.dps}`, 'No-passive Set I calculation');
    const noPassiveSet1 = await snapshot();
    await switchSet(2);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps > ${noPassiveSet1.dps} && ${state}.calc.totalDps < ${noPassiveSet3.dps}`, 'No-passive Set II calculation');
    const noPassiveSet2 = await snapshot();

    // 3. Reload full Set III build, check responsive layout + compact widths, switch III -> I -> II -> III and compare exact controls
    await coldImport(`#pob=${code}`, 3, 1);
    await points();
    if (!viewport.mobile) {
      try {
        for (const [width, height] of [[1280, 720], [768, 860]]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await cdp.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          await waitForBrowser(cdp, `Boolean(${control(width < 1280 ? 'poe2-mobile-strip-points-set3' : 'poe2-points-set3')})`, `Set III pill at ${width}px`);
          await inspectFunctionalTab(cdp, `Set III ${width}x${height}`, issues);
        }
      } finally {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      }
    }
    await items();
    await switchSet(1);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${noPassiveSet1.dps} &&
      !(${control('paperdoll-slot-Weapon 1 Set 3')}) && Boolean(${control('paperdoll-slot-Weapon 1')})`, 'Set I matches no-Set-III-passive control exactly');
    const first = await snapshot();
    assert(first.dps === noPassiveSet1.dps && first.dps < initial.dps && first.life < initial.life,
      `Set I must isolate both Set III sword and Set III passive: first=${first.dps}, control=${noPassiveSet1.dps}`);
    await inspectFunctionalTab(cdp, 'Set I isolated paperdoll', issues);

    // 4. Mid-switch Set I export & cold re-import (F3), PLUS verify Set III Exclusive skill drives Set III calculation in SkillsTab (F1)
    const set1ExportHash = await exportShareHash('Export while on Set I');
    const set1ExportXml = inflateSync(Buffer.from(decodeURIComponent(set1ExportHash.slice(5)), 'base64url')).toString('utf8');
    assert(/weaponSet="1"/.test(set1ExportXml) && /<WeaponSet3\b[^>]*nodes="59915"/.test(set1ExportXml) && /Weapon 1 Set 3/.test(set1ExportXml),
      'Mid-switch Set I export must preserve active Set I while retaining inactive Set III gear and passives');
    await coldImport(set1ExportHash, 1, 1);
    const restoredSet1 = await snapshot();
    assert(JSON.stringify(restoredSet1) === JSON.stringify(first),
      `Mid-switch Set I share round-trip changed state: first=${JSON.stringify(first)} restored=${JSON.stringify(restoredSet1)}`);

    // Open Skills tab while activeWeaponSet === 1, verify Set III chip and select Set III Exclusive as Main Skill (F1)
    await setMainSkillByLabel('Set III Exclusive');
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${initial.dps} && ${state}.calc.life === ${first.life}`,
      'Selecting Set III Exclusive skill calculates offence in Set III while retaining active Set I defence');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid^="skill-weapon-set-3-"]'))`, 'Visible Set III skill toggle chip');
    await inspectFunctionalTab(cdp, 'Set III Skills tab', issues);
    await setMainSkillByLabel('Main Sword');
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${first.dps} && ${state}.calc.life === ${first.life}`,
      'Returning to unrestricted Main Sword restores Set I isolation');

    // 5. Switch I -> II (verify exact passive isolation against noPassiveSet2) -> III (verify exact restoration)
    await cdpClick(cdp, viewport, navButton('Items'), 'Return to Items tab');
    await waitForBrowser(cdp, `Boolean(${control('paperdoll-slot-Weapon 1')})`, 'Set I paperdoll slot visible');
    await switchSet(2);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${noPassiveSet2.dps} &&
      !(${control('paperdoll-slot-Weapon 1 Set 3')}) && Boolean(${control('paperdoll-slot-Weapon 1 Swap')})`, 'Set II matches no-Set-III-passive control exactly');
    const second = await snapshot();
    assert(second.dps === noPassiveSet2.dps && second.dps > first.dps && second.dps < initial.dps && second.life > first.life && second.life < initial.life,
      `Set II must isolate Set III passive and calculate Set II sword: second=${second.dps}, control=${noPassiveSet2.dps}`);
    await switchSet(3);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${initial.dps} && ${state}.calc.life === ${initial.life} &&
      Boolean(${control('paperdoll-slot-Weapon 1 Set 3')})`, 'Set III restores identical damage, stats and slot');

    // 6. Post-switch Set III export & cold re-import + re-verify Set I/II isolation after re-import (F3)
    const afterSwitchHash = await exportShareHash('Export Set III after switching');
    const afterSwitchXml = inflateSync(Buffer.from(decodeURIComponent(afterSwitchHash.slice(5)), 'base64url')).toString('utf8');
    assert(/weaponSet="3"/.test(afterSwitchXml) && /<WeaponSet3\b[^>]*nodes="59915"/.test(afterSwitchXml), 'After-switch export must encode active Set III and its passive nodes');
    assert(/set1="false" set2="false" set3="true"/.test(afterSwitchXml) && /Weapon 1 Set 3/.test(afterSwitchXml), 'After-switch export must encode the Set III exclusive skill and weapon');
    await coldImport(afterSwitchHash, 3, 1);
    const restoredAfterSwitch = await snapshot();
    assert(JSON.stringify(restoredAfterSwitch) === JSON.stringify(initial),
      `After-switch share round-trip changed Set III state: initial=${JSON.stringify(initial)} restored=${JSON.stringify(restoredAfterSwitch)}`);
    await switchSet(1);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${noPassiveSet1.dps}`, 'Post-reimport Set I isolation matches control');
    await switchSet(2);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${noPassiveSet2.dps}`, 'Post-reimport Set II isolation matches control');
    await switchSet(3);
    await waitForBrowser(cdp, `${ready} && ${state}.calc.totalDps === ${initial.dps}`, 'Post-reimport Set III restoration matches initial');
    await points();
    await items();
    return {
      initial: { dps: initial.dps, life: initial.life },
      set1: { dps: first.dps, life: first.life, noPassiveControl: noPassiveSet1.dps },
      set2: { dps: second.dps, life: second.life, noPassiveControl: noPassiveSet2.dps },
      noPassiveSet3: noPassiveSet3.dps,
      roundTrip: { beforeSwitch: true, midSwitchSet1: true, afterSwitch: true },
    };
  });
}

async function verifyPoe2CraftingSimulator(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
    const state = 'window.__WEBPOB_STATE__?.()';
    const ready = `Boolean(${state} && ${state}.build?.game === 'poe2' && !${state}.dataLoading && ${state}.calcReady)`;
    const checkOverflow = async (label) => {
      const ov = await cdp.evaluate(`({
        doc: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      })`);
      if (ov.doc) issues.push(`Crafting Simulator horizontal overflow on ${viewport.name} (${label}): scrollWidth=${ov.sw} > clientWidth=${ov.cw}`);
    };

    const poe2CraftXml = [
      '<PathOfBuilding2>',
      '  <Build level="85" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver" buildName="PoE 2 1.0 Crafting E2E"/>',
      '  <Tree activeSpec="1"><Spec title="1.0" treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="1" nodes="54447"/></Tree>',
      '  <Items activeItemSet="1"><ItemSet id="1"/></Items><Skills/><Config/><Notes/>',
      '</PathOfBuilding2>',
    ].join('\n');
    const poe2CraftCode = deflateSync(poe2CraftXml).toString('base64url');
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${poe2CraftCode}` });
    await waitForBrowser(cdp, ready, 'PoE 2 1.0 build ready for Crafting Simulator');

    await cdpClick(
      cdp,
      viewport,
      `document.querySelector('[data-testid="nav-craft"]')`,
      'Open PoE 2 Crafting Simulator tab',
    );
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="poe2-crafting-simulator"]') && document.querySelector('[data-testid="craft-marks-panel"]') && document.querySelector('[data-testid="craft-experimental-disclaimer"]') && document.querySelector('[data-testid="craft-material-icon"][data-icon-state="artwork"]') && document.querySelector('[data-testid="craft-item-card-icon"] [data-testid="item-icon"][data-icon-state="artwork"]') && document.querySelector('[data-testid="craft-base-select"] [data-testid="item-icon"][data-icon-state="artwork"]'))`,
      'PoE 2 Crafting Simulator, Marks panel, Experimental disclaimer, and real game currency & equipment icons loaded',
      25_000,
    );
    const navBadgeText = await cdp.evaluate(`document.querySelector('[data-testid="nav-craft-experimental-badge"]')?.innerText || ''`);
    const disclaimerText = await cdp.evaluate(`document.querySelector('[data-testid="craft-experimental-disclaimer"]')?.innerText || ''`);
    assert(navBadgeText.includes('实验'), `Expected nav experimental badge in zh-CN, got "${navBadgeText}"`);
    assert(disclaimerText.includes('实验性功能') && disclaimerText.includes('免责声明'), `Expected experimental disclaimer text, got "${disclaimerText}"`);
    const baseTriggerText = await cdp.evaluate(`document.querySelector('[data-testid="craft-base-select"]')?.innerText || ''`);
    assert(!/\(Lv\.\d+\)/.test(baseTriggerText), `Base selector should not glue level onto equipment name, got "${baseTriggerText}"`);
    await sleep(300);
    await checkOverflow('initial workbench');

    // Verify streamlined modifier pool renders cleanly without raw weight numbers (switch panes on mobile)
    if (viewport.mobile) {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-mobile-pane-pool"]')`, 'Switch mobile crafting pane to Pool');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-pool-list"] button'))`, 'Mobile modifier pool groups visible');
      const mobilePoolText = await cdp.evaluate(`document.querySelector('[data-testid="craft-pool-list"]')?.innerText || ''`);
      assert(!/\bW:\d+/.test(mobilePoolText), 'Streamlined modifier pool should not expose raw weight numbers');
      await checkOverflow('mobile pool pane');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-mobile-pane-materials"]')`, 'Switch mobile crafting pane to Materials');
      await sleep(200);
      await checkOverflow('mobile materials pane');
    } else {
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-pool-list"] button'))`, 'Desktop modifier pool groups visible');
      const desktopPoolText = await cdp.evaluate(`document.querySelector('[data-testid="craft-pool-list"]')?.innerText || ''`);
      assert(!/\bW:\d+/.test(desktopPoolText), 'Streamlined modifier pool should not expose raw weight numbers');
      const consumptionBelowItem = await cdp.evaluate(`(() => {
        const item = document.querySelector('[data-testid="craft-item-explicits"]');
        const cons = document.querySelector('[data-testid="craft-consumption-panel"]');
        if (!item || !cons) return false;
        return cons.getBoundingClientRect().top > item.getBoundingClientRect().top;
      })()`);
      assert(consumptionBelowItem, 'Materials consumed panel should sit directly below the item card');
    }

    // Verify hover popover opens right next to hovered Omen/Orb & Inspect Only mode safely inspects without consuming
    if (!viewport.mobile) {
      const omenPt = await cdp.evaluate(`(async () => {
        const el = document.querySelector('[data-testid="craft-omen-grid"] button');
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      assert(Boolean(omenPt), 'Omen icon grid should render Omen buttons');
      await sleep(120);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: omenPt.x, y: omenPt.y });
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-hover-popover"]'))`, 'Hovering Omen icon pops up floating explanation popover');
      const popoverInView = await cdp.evaluate(`(() => {
        const p = document.querySelector('[data-testid="craft-hover-popover"]');
        if (!p) return false;
        const r = p.getBoundingClientRect();
        return r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && p.innerText.includes('预兆');
      })()`);
      assert(popoverInView, 'Floating Omen hover popover must stay inside viewport with localized explanation');
    }

    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-reset-normal-btn"]')`, 'Reset item to Normal');
    await sleep(150);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-inspect-mode-toggle"]')`, 'Enable Inspect Only mode');
    await sleep(100);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-orb-OrbofAlchemy"]')`, 'Safely inspect Orb of Alchemy without consuming');
    await sleep(150);
    const inspectedAlchemy = await cdp.evaluate(`document.querySelector('[data-testid="craft-effect-inspector"]')?.innerText || ''`);
    assert(inspectedAlchemy.includes('点金石'), `Inspect Only click should show Orb of Alchemy explanation, got "${inspectedAlchemy.slice(0, 80)}"`);
    const stillNormalAfterInspect = await cdp.evaluate(`!Array.from(document.querySelectorAll('[data-testid="craft-mark-select"] option')).some(o => o.value && !o.disabled)`);
    assert(stillNormalAfterInspect, 'Inspect Only mode must not consume or transform the Normal item');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-inspect-mode-toggle"]')`, 'Disable Inspect Only mode');
    await sleep(100);

    // Craft Normal -> Rare via Alchemy, select an eligible Conqueror Forgemark, apply it, then Reforge Marks -> Fractured
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-orb-OrbofAlchemy"]')`, 'Apply Orb of Alchemy');
    await waitForBrowser(
      cdp,
      `Boolean(Array.from(document.querySelectorAll('[data-testid="craft-mark-select"] option')).find(o => o.value && !o.disabled))`,
      'Rare item forged and eligible Conqueror Mark available',
    );
    await cdp.evaluate(`(() => {
      const sel = document.querySelector('[data-testid="craft-mark-select"]');
      const opt = Array.from(sel.options).find(o => o.value && !o.disabled);
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, opt.value);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="craft-apply-mark"]') && !document.querySelector('[data-testid="craft-apply-mark"]').disabled)`,
      'Apply Conqueror Mark button enabled',
    );
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-apply-mark"]')`, 'Apply Conqueror Forgemark');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="craft-reforge-marks"]') && !document.querySelector('[data-testid="craft-reforge-marks"]').disabled)`,
      'Reforge Marks button enabled after marking modifier',
    );
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-reforge-marks"]')`, 'Reforge Marks to reveal Fractured modifier');
    await waitForBrowser(
      cdp,
      `!document.querySelector('[data-testid="craft-reforge-marks"]')`,
      'Pending marks cleared after Reforge',
    );
    if (viewport.mobile) {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-mobile-pane-item"]')`, 'Switch mobile crafting pane to Item');
      await sleep(200);
      await checkOverflow('mobile item pane after reforge');
    }
    const postReforgeText = await cdp.evaluate(`document.querySelector('[data-testid="poe2-crafting-simulator"]')?.innerText || ''`);
    assert(!/\[[^\]|]+\|[^\]]+\]/.test(postReforgeText), 'Raw PoE 2 [Key|Display] markup leaked in Crafting Simulator');
    await checkOverflow('after forgemark reforge');

    // Open 1.0 Crafting Reference Guide modal & check Tencent CN terminology + zero overflow
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-guide-open-btn"]')`, 'Open Crafting Guide modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-guide-1-0-systems"]'))`, 'Crafting 1.0 Systems Guide rendered');
    const guideText = await cdp.evaluate(`document.querySelector('[data-testid="craft-guide-modal"]')?.innerText || ''`);
    assert(guideText.includes('熔炉印记') && guideText.includes('鲜血印记') && guideText.includes('预兆'), 'Crafting Guide missing official Tencent CN 1.0 terms');
    await checkOverflow('crafting guide modal');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-guide-close-btn"]')`, 'Close Crafting Guide modal');
    await sleep(150);

    // Open 1.0 Formula Crafting Handbook modal, verify 16 formulas, load starter, and import into Planner
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-formula-book-btn"]')`, 'Open 1.0 Formula Book modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-formula-book-modal"][open]') && document.querySelector('[data-testid="formula-load-workbench"]') && document.querySelector('[data-testid="formula-open-planner"]'))`, 'Formula Book modal rendered');
    const formulaText = await cdp.evaluate(`document.querySelector('[data-testid="craft-formula-book-modal"]')?.innerText || ''`);
    assert(formulaText.includes('公式化做装宝典') && !/\[[^\]|]+\|[^\]]+\]/.test(formulaText), 'Formula Book missing CN copy or leaked raw PoE 2 markup');
    await checkOverflow('formula book modal');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="formula-load-workbench"]')`, 'Load first Formula starter into workbench');
    await waitForBrowser(cdp, `!document.querySelector('[data-testid="craft-formula-book-modal"]')`, 'Formula Book closed after starter load');
    await checkOverflow('after formula starter load');

    // Open Endgame Workbench Tools panel (Runes, Hinekora, Vaal Infuser & Anoint, Recombinator)
    if (viewport.mobile) {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-mobile-pane-materials"]')`, 'Switch mobile crafting pane to Materials for Endgame Tools');
      await sleep(120);
    }
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-endgame-tools-panel"] > summary')`, 'Expand Endgame Workbench Tools panel');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-endgame-tools-panel"][open]'))`, 'Endgame Workbench Tools expanded');
    await checkOverflow('endgame tools panel');

    // Reopen Formula Book and import recipe into MDP Route Planner (verifies Smart ilvl Optimizer + Decision Tree view)
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-formula-book-btn"]')`, 'Reopen Formula Book modal');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="formula-open-planner"]'))`, 'Formula Book planner button ready');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="formula-open-planner"]')`, 'Import formula into MDP Route Planner');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-route-planner-modal"]') && document.querySelector('[data-testid="craft-route-disclaimer"]') && document.querySelector('[data-testid="craft-route-ilvl-optimizer"]') && document.querySelector('[data-testid="craft-route-view-tree-btn"]'))`, 'MDP Route Planner modal, disclaimer, smart ilvl optimizer & decision tree toggle rendered');
    await checkOverflow('route planner modal');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-route-view-tree-btn"]')`, 'Switch Route Planner to Conditional Decision Tree view');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-decision-tree"]'))`, 'Conditional Decision Tree rendered');
    const treeText = await cdp.evaluate(`document.querySelector('[data-testid="craft-decision-tree"]')?.innerText || ''`);
    assert(treeText.length > 10 && !/\[[^\]|]+\|[^\]]+\]/.test(treeText), 'Decision Tree missing content or leaked raw markup');
    await checkOverflow('route planner decision tree');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-route-close-btn"]')`, 'Close MDP Route Planner modal');
    await sleep(150);

    return { marksReforged: true, guideVerified: true, formulaBookVerified: true, endgameToolsVerified: true, routeModalVerified: true, decisionTreeVerified: true };
  });
}

async function verifyPoe2DirtyImportTreeParity(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
    const state = 'window.__WEBPOB_STATE__?.()';
    const ready = `Boolean(${state} && !${state}.dataLoading && ${state}.calcReady)`;
    const control = id => visible(`[data-testid="${id}"]`);

    // Purely synthetic dirty PoE 2 1.0 XML (Sorceress fallback + stray 54447 start node + Assassin nodes + multi-choice Override + 1.0 jewel sockets 32671/53779)
    const dirtyXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<PathOfBuilding2>',
      '  <Build level="86" targetVersion="0_1" className="Sorceress" ascendClassName="" mainSocketGroup="1" activeWeaponSet="1" />',
      '  <Tree activeSpec="1">',
      '    <Spec title="Default" treeVersion="1_0" classId="7" ascendClassId="0" nodes="54447,44683,10364,12925,30634,36479,48198,1053,11312,12799,25344,43404,49159,32671,53779,2134,29527">',
      '      <Overrides>',
      '        <Override nodeId="11312" dn="无踪幽影">Deflect all Hits while in Stealth</Override>',
      '      </Overrides>',
      '    </Spec>',
      '  </Tree>',
      '  <Skills activeSkillSet="1">',
      '    <SkillSet id="1">',
      '      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">',
      '        <Gem skillId="MeleeDaggerPlayer" nameSpec="Dagger Stab" level="19" quality="0" enabled="true" />',
      '      </Skill>',
      '    </SkillSet>',
      '  </Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">',
      'Rarity: UNIQUE',
      'Controlled Metamorphosis',
      'Diamond',
      'Radius: Variable',
      'Implicits: 0',
      'Only affects Passives in Very Large Ring',
      'Passives in Radius can be Allocated without being connected to your tree',
      '-11% to all Elemental Resistances',
      '    </Item>',
      '    <Item id="2">',
      'Rarity: RARE',
      'Synthetic Echo',
      'Time-Lost Emerald',
      'Radius: Small',
      'Implicits: 0',
      'Small Passive Skills in Radius also grant Herald Skills deal 4% increased Damage',
      'Notable Passive Skills in Radius also grant 5% increased Magnitude of Poison you inflict',
      '    </Item>',
      '    <Item id="3">',
      'Rarity: RARE',
      'Synthetic Fang',
      'Parrying Dagger',
      'Quality: 20',
      'Implicits: 0',
      '100% increased Physical Damage',
      'Adds 15 to 30 Physical Damage',
      '    </Item>',
      '    <ItemSet id="1">',
      '      <Slot name="Weapon 1" itemId="3" />',
      '      <Slot name="Jewel 32671" itemId="1" />',
      '      <Slot name="Jewel 53779" itemId="2" />',
      '    </ItemSet>',
      '  </Items>',
      '</PathOfBuilding2>',
    ].join('\n');
    const dirtyCode = deflateSync(Buffer.from(dirtyXml, 'utf8')).toString('base64url');

    // 1. Open WebPoB in zh-CN, navigate to Import/Export tab, paste encoded PoB code & click Import
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN` });
    await waitForBrowser(
      cdp,
      `document.documentElement?.lang === 'zh-CN' && ${ready}`,
      'WebPoB zh-CN initial load',
    );
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Open zh-CN Import / Export tab');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="main-build-import-input"]'))`,
      'Import PoB textarea visible',
    );
    await fillControl(cdp, `document.querySelector('[data-testid="main-build-import-input"]')`, dirtyCode);
    await cdpClick(cdp, viewport, mainButton('导入 BD'), 'Submit PoE 2 1.0 dirty PoB code');

    // 2. Wait for import completion and verify Shadow/Assassin recovery + Override preservation
    await waitForBrowser(
      cdp,
      `${ready} && ${state}.build?.game === 'poe2' && ${state}.build?.classId === 'Shadow' && ${state}.build?.ascendancyId === 'Assassin' && (document.querySelector('main')?.innerText || '').includes('BD 导入成功')`,
      'PoE 2 1.0 dirty import completed with Shadow/Assassin recovery',
      25_000,
    );

    if (viewport.mobile) {
      const compactHeaderText = await cdp.evaluate(`document.querySelector('header')?.innerText || ''`);
      assert(compactHeaderText.includes('刺客'), `Mobile header should show Assassin (刺客), got "${compactHeaderText}"`);
      assert(!/魔巫|Sorceress/i.test(compactHeaderText), `Mobile header must not show Sorceress (魔巫), got "${compactHeaderText}"`);
      await setMobileMenu(cdp, viewport, true);
      await waitForBrowser(
        cdp,
        `Boolean(${control('mobile-class-select')}) && Boolean(${control('mobile-ascendancy-select')})`,
        'Mobile menu class & ascendancy selects visible',
      );
      const mobileMeta = await cdp.evaluate(`({
        classText: (${control('mobile-class-select')})?.innerText?.trim() || '',
        classVal: (${control('mobile-class-select')})?.getAttribute('data-value') || '',
        ascText: (${control('mobile-ascendancy-select')})?.innerText?.trim() || '',
        ascVal: (${control('mobile-ascendancy-select')})?.getAttribute('data-value') || '',
      })`);
      assert(
        mobileMeta.classVal === 'Shadow' && mobileMeta.classText.includes('暗影') && !/魔巫|Sorceress/i.test(mobileMeta.classText),
        `Expected mobile class Shadow/暗影 without Sorceress/魔巫, got ${JSON.stringify(mobileMeta)}`,
      );
      assert(
        mobileMeta.ascVal === 'Assassin' && mobileMeta.ascText.includes('刺客'),
        `Expected mobile ascendancy Assassin/刺客, got ${JSON.stringify(mobileMeta)}`,
      );
      await setMobileMenu(cdp, viewport, false);
    } else {
      await waitForBrowser(
        cdp,
        `Boolean(${control('topbar-class-select')}) && Boolean(${control('topbar-ascendancy-select')})`,
        'Desktop topbar class & ascendancy selects visible',
      );
      const desktopMeta = await cdp.evaluate(`({
        classText: (${control('topbar-class-select')})?.innerText?.trim() || '',
        classVal: (${control('topbar-class-select')})?.getAttribute('data-value') || '',
        ascText: (${control('topbar-ascendancy-select')})?.innerText?.trim() || '',
        ascVal: (${control('topbar-ascendancy-select')})?.getAttribute('data-value') || '',
      })`);
      assert(
        desktopMeta.classVal === 'Shadow' && desktopMeta.classText.includes('暗影') && !/魔巫|Sorceress/i.test(desktopMeta.classText),
        `Expected desktop class Shadow/暗影 without Sorceress/魔巫, got ${JSON.stringify(desktopMeta)}`,
      );
      assert(
        desktopMeta.ascVal === 'Assassin' && desktopMeta.ascText.includes('刺客'),
        `Expected desktop ascendancy Assassin/刺客, got ${JSON.stringify(desktopMeta)}`,
      );
    }

    const importedState = await cdp.evaluate(`(() => {
      const s = window.__WEBPOB_STATE__();
      const persisted = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build;
      return {
        classId: s.build.classId,
        ascendancyId: s.build.ascendancyId,
        allocatedNodeIds: s.build.allocatedNodeIds || [],
        socketedJewels: s.build.socketedJewels || {},
        masteryEffect11312: String(persisted?.tree?.masteryEffects?.['11312'] ?? persisted?.tree?.masteryEffects?.[11312] ?? ''),
        override11312: persisted?.tree?.nodeOverrides?.['11312'] || persisted?.tree?.nodeOverrides?.[11312] || null,
      };
    })()`);
    const expectedNodes = [44683, 10364, 12925, 30634, 36479, 48198, 1053, 11312, 12799, 25344, 43404, 49159, 32671, 53779, 2134, 29527];
    assert(!importedState.allocatedNodeIds.includes(54447), `Stray Sorceress start node 54447 must be pruned: ${JSON.stringify(importedState.allocatedNodeIds)}`);
    const missingNodes = expectedNodes.filter(id => !importedState.allocatedNodeIds.includes(id));
    assert(
      missingNodes.length === 0,
      `Recovered tree missing expected Shadow/Assassin/jewel nodes ${JSON.stringify(missingNodes)}: ${JSON.stringify(importedState.allocatedNodeIds)}`,
    );
    assert(
      importedState.masteryEffect11312 === '7897' && !importedState.override11312,
      `Multi-choice Override on node 11312 (无踪幽影) must resolve into masteryEffects['11312']='7897' with no redundant nodeOverrides: masteryEffect=${JSON.stringify(importedState.masteryEffect11312)}, override=${JSON.stringify(importedState.override11312)}`,
    );
    assert(
      Boolean(importedState.socketedJewels['32671']) && Boolean(importedState.socketedJewels['53779']),
      `Expected both 1.0 jewel sockets 32671 & 53779 bound in state, got ${JSON.stringify(importedState.socketedJewels)}`,
    );
    await inspectFunctionalTab(cdp, `PoE 2 1.0 dirty import tab (${viewport.name})`, issues);

    // 3. Navigate to Passive Tree tab: verify canvas renders cleanly, passive count reflects recovered build, 0 overflow
    await cdpClick(cdp, viewport, navButton('天赋树'), 'Open Passive Tree tab');
    const pointsTestId = viewport.mobile ? 'mobile-poe2-points-normal' : 'poe2-points-normal';
    await waitForBrowser(
      cdp,
      `(() => {
        const canvas = document.querySelector('main canvas');
        const pill = ${control(pointsTestId)};
        if (!canvas || !pill) return false;
        const r = canvas.getBoundingClientRect();
        return canvas.width > 0 && canvas.height > 0 && r.width > 0 && r.height > 0;
      })()`,
      'Passive Tree canvas and PoE 2 points bar rendered',
      20_000,
    );
    const treeCheck = await cdp.evaluate(`(() => {
      const canvas = document.querySelector('main canvas');
      const r = canvas.getBoundingClientRect();
      const pill = ${control(pointsTestId)};
      return {
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        rectWidth: Math.round(r.width),
        rectHeight: Math.round(r.height),
        pointsText: pill?.innerText?.trim() || '',
      };
    })()`);
    assert(
      treeCheck.canvasWidth > 0 && treeCheck.canvasHeight > 0 && treeCheck.rectWidth > 0 && treeCheck.rectHeight > 0,
      `Passive Tree canvas failed to render cleanly: ${JSON.stringify(treeCheck)}`,
    );
    assert(
      /\b9\s*\//.test(treeCheck.pointsText),
      `Expected recovered passive count 9/budget (without stray 54447) in "${treeCheck.pointsText}"`,
    );
    await inspectFunctionalTab(cdp, `PoE 2 1.0 dirty import tree (${viewport.name})`, issues);

    // 4. Navigate to Items tab: verify 1.0 jewel sockets 32671 & 53779 + both equipped jewels rendered, 0 overflow
    await cdpClick(cdp, viewport, navButton('装备'), 'Open Items tab');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="items-jewel-sockets-section"]')) && Boolean(document.querySelector('[data-testid="jewel-socket-row-32671"]')) && Boolean(document.querySelector('[data-testid="jewel-socket-row-53779"]'))`,
      'Items tab jewel sockets 32671 and 53779 rendered',
      20_000,
    );
    const jewelCheck = await cdp.evaluate(`({
      sectionText: document.querySelector('[data-testid="items-jewel-sockets-section"]')?.innerText || '',
      row32671: document.querySelector('[data-testid="jewel-socket-row-32671"]')?.innerText || '',
      row53779: document.querySelector('[data-testid="jewel-socket-row-53779"]')?.innerText || '',
    })`);
    assert(
      /Controlled Metamorphosis|受控蜕变|可控变形/i.test(jewelCheck.row32671) && !/空珠宝槽|未点亮/.test(jewelCheck.row32671),
      `Jewel socket 32671 missing Controlled Metamorphosis: "${jewelCheck.row32671}"`,
    );
    assert(
      /Time-Lost Emerald|失落的翡翠|时迭翡翠/i.test(jewelCheck.row53779) && !/空珠宝槽|未点亮/.test(jewelCheck.row53779),
      `Jewel socket 53779 missing Time-Lost Emerald: "${jewelCheck.row53779}"`,
    );
    await inspectFunctionalTab(cdp, `PoE 2 1.0 dirty import items (${viewport.name})`, issues);

    // 5. Dirty 0_5 localStorage -> live 1.0 WeGame ?import= URL must NEVER stay pinned on 0_5!
    let wegameAfterDirty = null;
    if (process.env.SKIP_LIVE_CN_E2E !== '1') {
      const wegameV1Entry = cnFixtures.builds.find(b => b.id === 'cn-poe2-1_0-wegame-chayula');
      assert(Boolean(wegameV1Entry?.importUrl), 'Missing cn-poe2-1_0-wegame-chayula in cn-share-links.json');
      await cdp.evaluate(`(() => {
        const raw = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}');
        if (raw?.build?.tree) {
          raw.build.tree.treeVersion = '0_5';
          if (Array.isArray(raw.build.treeSpecs)) {
            raw.build.treeSpecs = raw.build.treeSpecs.map(s => ({ ...s, treeVersion: '0_5' }));
          }
          localStorage.setItem('webpob_state_v1', JSON.stringify(raw));
        }
        localStorage.setItem('webpob_poe2_tree_epoch', '1_0');
      })()`);
      const wegameNavUrl = `${BASE_URL}/?lang=zh-CN&import=${encodeURIComponent(wegameV1Entry.importUrl)}`;
      await cdp.send('Page.navigate', { url: wegameNavUrl });
      await waitForBrowser(
        cdp,
        `${ready} && ${state}.build?.game === 'poe2' && ${state}.build?.classId === 'Monk' && ${state}.build?.ascendancyId === 'Acolyte of Chayula' && Object.keys(${state}.build?.socketedJewels || {}).length >= 3`,
        'Dirty 0_5 localStorage -> 1.0 WeGame ?import= upgraded to 1_0 with all 3 jewels',
        45_000,
      );
      wegameAfterDirty = await cdp.evaluate(`(() => {
        const s = window.__WEBPOB_STATE__();
        const persisted = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build;
        return {
          treeVersion: persisted?.tree?.treeVersion || '',
          socketedJewels: s.build.socketedJewels || {},
          mastery52395: String(persisted?.tree?.masteryEffects?.['52395'] ?? persisted?.tree?.masteryEffects?.[52395] ?? ''),
        };
      })()`);
      assert(
        wegameAfterDirty.treeVersion === '1_0',
        `Stale 0_5 localStorage hijacked 1.0 WeGame import onto "${wegameAfterDirty.treeVersion}"`,
      );
      assert(
        wegameAfterDirty.mastery52395 === '664',
        `Expected 1.0 Chayula masteryEffect 52395=664 after dirty 0_5 reload, got ${JSON.stringify(wegameAfterDirty)}`,
      );
      for (const sockId of (wegameV1Entry.expected?.requireSocketedJewelNodes ?? [25970, 28544, 47055]).map(String)) {
        assert(
          Boolean(wegameAfterDirty.socketedJewels[sockId]),
          `Expected 1.0 jewel socket ${sockId} bound after dirty 0_5 reload, got ${JSON.stringify(wegameAfterDirty.socketedJewels)}`,
        );
      }
    }

    return {
      classId: importedState.classId,
      ascendancyId: importedState.ascendancyId,
      allocatedNodeCount: importedState.allocatedNodeIds.length,
      masteryEffect11312: importedState.masteryEffect11312,
      override11312: importedState.override11312,
      wegameAfterDirty,
      treeCheck,
      jewelSockets: ['32671', '53779'],
    };
  });
}

async function verifyDualGameCraftWorkbenchAudit(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
    const state = 'window.__WEBPOB_STATE__?.()';
    const checkOverflow = async (label) => {
      const ov = await cdp.evaluate(`({
        doc: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      })`);
      if (ov.doc) issues.push(`Craft workbench overflow on ${viewport.name} (${label}): scrollWidth=${ov.sw} > clientWidth=${ov.cw}`);
    };
    const setSelect = async (selector, value) => {
      await cdp.evaluate(`(async () => {
        const sel = document.querySelector(${JSON.stringify(selector)});
        if (!sel) throw new Error('Missing select: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, ${JSON.stringify(value)});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
    };

    const evidence = {};
    if (gameFilter !== 'poe2') {
      // Part 1: PoE 1 zh-TW — Unique Workbench (Catalyst, Double Corrupt, Multi-Tier, Influence, Divine) + Rare Workbench (Catalyst Mobile Width, Eldritch, Synth Tier, Sockets, Flask)
      const poe1Xml = [
        '<PathOfBuilding>',
        '  <Build level="90" className="Witch" ascendClassName="Necromancer"/>',
        '  <Tree activeSpec="1"><Spec title="3.30" treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447"/></Tree>',
        '  <Items activeItemSet="1">',
        '    <Item id="1">',
        'Rarity: UNIQUE',
        'Astramentis',
        'Onyx Amulet',
        'Implicits: 1',
        '{tags:attribute}+13 to all Attributes',
        '{tags:attribute}+90 to all Attributes',
        '-4 Physical Damage taken from Attack Hits',
        '    </Item>',
        '    <Item id="2">',
        'Rarity: RARE',
        'Audit Chest',
        'Vaal Regalia',
        'Sockets: B-B-B-B',
        'Implicits: 0',
        '+90 to maximum Life',
        '    </Item>',
        '    <Item id="3">',
        'Rarity: UNIQUE',
        'Call of the Brotherhood',
        'Two-Stone Ring',
        'Implicits: 1',
        '+14% to Cold and Lightning Resistances',
        '+20 to Intelligence',
        '20% increased Lightning Damage',
        '35% increased Mana Regeneration Rate',
        '40% of Lightning Damage Converted to Cold Damage',
        'Your spells have 100% chance to Shock against Frozen Enemies',
        '    </Item>',
        '    <ItemSet id="1">',
        '      <Slot name="Amulet" itemId="1"/>',
        '      <Slot name="Body Armour" itemId="2"/>',
        '      <Slot name="Ring 1" itemId="3"/>',
        '    </ItemSet>',
        '  </Items>',
        '  <Skills/><Config/><Notes/>',
        '</PathOfBuilding>',
      ].join('\n');
      const poe1Code = deflateSync(poe1Xml).toString('base64url');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW#pob=${poe1Code}` });
      await waitForBrowser(
        cdp,
        `Boolean(${state} && ${state}.build?.game === 'poe1' && ${state}.build?.equippedSlots?.includes('Amulet') && !${state}.dataLoading && ${state}.calcReady)`,
        'PoE 1 zh-TW craft audit build ready',
      );
      await cdpClick(cdp, viewport, navButton('裝備'), 'Open PoE 1 Items tab (zh-TW)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="equipment-slot-Amulet"]'))`, 'PoE 1 Amulet slot visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Amulet"] span')`, 'Select PoE 1 Unique Amulet');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="poe1-unique-workbench"]') && document.querySelectorAll('[data-testid="poe1-unique-corrupt-implicit-0"] option').length > 10)`,
        'PoE 1 Unique Workbench mounted with populated Corrupted Implicit choices',
      );
      await checkOverflow('poe1 unique workbench zh-TW');

      // Verify Catalyst, Double Corrupt, Influence & Divine on PoE 1 Unique Amulet
      const beforeCatLife = await cdp.evaluate(`${state}.calc?.life ?? 0`);
      await setSelect('[data-testid="poe1-unique-catalyst-select"]', 'Intrinsic');
      await waitForBrowser(
        cdp,
        `(${state}.calc?.life ?? 0) > ${beforeCatLife}`,
        'PoE 1 Intrinsic Catalyst increases Life via Str live',
      );
      const corruptOpt1 = await cdp.evaluate(`(() => {
      const opts = Array.from(document.querySelectorAll('[data-testid="poe1-unique-corrupt-implicit-0"] option')).filter(o => o.value);
      const bad = opts.filter(o => /\\b(?:increased|reduced|to maximum|to all)\\b/i.test(o.textContent || ''));
      return { count: opts.length, badCount: bad.length, firstVal: opts[0]?.value ?? '' };
    })()`);
      assert(corruptOpt1.count > 10, `Expected >10 PoE 1 corrupted implicits on Amulet, got ${corruptOpt1.count}`);
      assert(corruptOpt1.badCount === 0, `Found ${corruptOpt1.badCount} untranslated English corrupted implicits in PoE 1 zh-TW`);
      await setSelect('[data-testid="poe1-unique-corrupt-implicit-0"]', corruptOpt1.firstVal);
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="poe1-unique-corrupt-implicit-1"]'))`,
        'PoE 1 Unique Double Corrupt 2nd dropdown appeared',
      );
      const corruptOpt2 = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-testid="poe1-unique-corrupt-implicit-1"] option')).find(o => o.value)?.value ?? ''`);
      assert(Boolean(corruptOpt2), 'Expected non-empty 2nd corrupted implicit option');
      await setSelect('[data-testid="poe1-unique-corrupt-implicit-1"]', corruptOpt2);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe1-unique-influence-shaper"]')`, 'Toggle Shaper influence on PoE 1 Unique');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="poe1-unique-influence-shaper"]')?.getAttribute('aria-pressed') === 'true'`,
        'PoE 1 Unique Shaper influence toggled active',
      );
      const beforeDivineLife = await cdp.evaluate(`${state}.calc?.life ?? 0`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe1-unique-divine-max"]')`, 'Max Divine rolls on PoE 1 Unique');
      await waitForBrowser(
        cdp,
        `(${state}.calc?.life ?? 0) > ${beforeDivineLife}`,
        'PoE 1 Unique Max Divine rolls increased Life live',
      );
      await checkOverflow('poe1 unique workbench after edits');

      // Select PoE 1 Unique Ring 1 -> exercise multi-tier corrupted implicit tier dropdown (T1 -> T2)
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Ring 1"] span')`, 'Select PoE 1 Unique Ring 1');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="poe1-unique-corrupt-implicit-0"] option[value="corrupted:corrupted:AddedFireDamageSpellsAndAttacks"]'))`,
        'PoE 1 Unique Ring multi-tier corrupted implicit option visible',
      );
      await setSelect('[data-testid="poe1-unique-corrupt-implicit-0"]', 'corrupted:corrupted:AddedFireDamageSpellsAndAttacks');
      await waitForBrowser(
        cdp,
        `document.querySelectorAll('[data-testid="poe1-unique-corrupt-tier-0"] option').length >= 2`,
        'PoE 1 Unique multi-tier corrupted tier selector visible',
      );
      const ringTier2Val = await cdp.evaluate(`document.querySelectorAll('[data-testid="poe1-unique-corrupt-tier-0"] option')[1]?.value ?? ''`);
      await setSelect('[data-testid="poe1-unique-corrupt-tier-0"]', ringTier2Val);
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="poe1-unique-corrupt-tier-0"]')?.value === ${JSON.stringify(ringTier2Val)}`,
        'PoE 1 Unique corrupted tier switched to T2 cleanly without snapping back',
      );
      await checkOverflow('poe1 unique ring multi-tier corrupt');

      // Select empty PoE 1 Ring 2 -> verify zh-TW Catalyst section & readable select width on mobile + multi-tier Corrupted picker
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Ring 2"] span')`, 'Select PoE 1 Ring 2');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="rare-workbench"] select[aria-label="選擇催化劑"]'))`,
        'PoE 1 Ring 2 Rare Workbench with zh-TW Catalyst select rendered',
      );
      const ring2WbCheck = await cdp.evaluate(`(() => {
      const wb = document.querySelector('[data-testid="rare-workbench"]');
      const sel = wb?.querySelector('select[aria-label="選擇催化劑"]');
      const rect = sel?.getBoundingClientRect();
      return { text: wb?.innerText || '', selectWidth: rect ? Math.round(rect.width) : 0 };
    })()`);
      assert(!/选择前缀词缀|选择后缀词缀|饰品催化剂|催化品质|没有符合条件/.test(ring2WbCheck.text), `Simplified Chinese leaked in zh-TW Ring Rare Workbench: ${ring2WbCheck.text.slice(0, 200)}`);
      assert(ring2WbCheck.selectWidth >= 140, `Catalyst select too narrow on ${viewport.name}: ${ring2WbCheck.selectWidth}px`);
      // Exercise workbench-corrupted-tier-0 on PoE 1 Ring 2
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-corrupted-picker"]')`, 'Open PoE 1 Ring 2 corrupted picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] input'))`, 'Corrupted search input visible');
      await fillControl(cdp, `document.querySelector('[data-testid="workbench-affix-submenu"] input')`, 'Spells and Attacks');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button'))`, 'Multi-tier Ring corrupted option filtered');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick multi-tier Ring corrupted implicit');
      await waitForBrowser(cdp, `document.querySelectorAll('[data-testid="workbench-corrupted-tier-0"] option').length >= 2`, 'Rare Workbench corrupted tier selector visible');
      const rareCorrT2 = await cdp.evaluate(`document.querySelectorAll('[data-testid="workbench-corrupted-tier-0"] option')[1]?.value ?? ''`);
      await setSelect('[data-testid="workbench-corrupted-tier-0"]', rareCorrT2);
      await waitForBrowser(cdp, `document.querySelector('[data-testid="workbench-corrupted-tier-0"]')?.value === ${JSON.stringify(rareCorrT2)}`, 'Rare Workbench corrupted tier switched to T2');
      await checkOverflow('poe1 rare ring catalyst and multi-tier corrupt');

      // Switch to Body Armour (Rare) -> verify Eldritch -> Synth mutual exclusion, multi-tier Synth select & 6L Sockets
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Body Armour"] span')`, 'Select PoE 1 Body Armour');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="rare-workbench"]') && document.querySelector('[data-testid="workbench-eldritch-slot"]') && document.querySelector('[data-testid="workbench-synthesised-slot"]'))`,
        'PoE 1 Rare Workbench with Eldritch & Synthesised slots rendered',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-exarch-picker"]')`, 'Open PoE 1 Searing Exarch picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button'))`, 'Exarch affix options visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick Searing Exarch implicit');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]') && !(document.querySelector('[data-testid="workbench-exarch-picker"]')?.textContent || '').includes('選擇熾陽基底')`, 'Exarch implicit active');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-synth-picker-0"]')`, 'Open PoE 1 Synthesised picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button'))`, 'Synthesised affix options visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick Synthesised implicit (auto-clears Eldritch)');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="workbench-affix-submenu"]') && (document.querySelector('[data-testid="workbench-exarch-picker"]')?.textContent || '').includes('選擇熾陽基底')`,
        'Synthesised implicit auto-cleared Searing Exarch implicit',
      );
      const hasSynthTierSelect = await cdp.evaluate(`document.querySelectorAll('[data-testid="workbench-synth-tier-0"] option').length >= 2`);
      if (hasSynthTierSelect) {
        const synthT2 = await cdp.evaluate(`document.querySelectorAll('[data-testid="workbench-synth-tier-0"] option')[1]?.value ?? ''`);
        await setSelect('[data-testid="workbench-synth-tier-0"]', synthT2);
        await waitForBrowser(cdp, `document.querySelector('[data-testid="workbench-synth-tier-0"]')?.value === ${JSON.stringify(synthT2)}`, 'Synthesised tier switched to T2');
      }
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-socket-maxlink"]')`, 'Set 6L sockets on PoE 1 Rare Body Armour');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-socket-5"]')) && document.querySelectorAll('[data-testid^="workbench-socket-link-"][aria-pressed="true"]').length === 5`,
        '6L sockets rendered with 6 sockets and 5 active links',
      );
      await checkOverflow('poe1 rare workbench eldritch/synth/sockets');

      // Switch to Flask 1 -> verify PoE 1 Flask Rare Workbench works & hides dead Corrupted Implicits section
      const flasksCollapsed = await cdp.evaluate(`document.querySelector('[data-testid="slot-group-toggle-flasks"]')?.getAttribute('aria-expanded') === 'false'`);
      if (flasksCollapsed) {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="slot-group-toggle-flasks"]')`, 'Expand PoE 1 Flasks group');
      }
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="equipment-slot-Flask 1"]'))`, 'PoE 1 Flask 1 slot visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Flask 1"] span')`, 'Select PoE 1 Flask 1');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="rare-workbench"]') && Number(document.querySelector('[data-testid="workbench-base-picker"]')?.getAttribute('data-base-count') || 0) >= 40)`,
        'PoE 1 Flask Workbench loaded with 40+ Flask bases',
      );
      const flaskCorruptHidden = await cdp.evaluate(`!document.querySelector('[data-testid="workbench-corrupted-slot"]')`);
      assert(flaskCorruptHidden, 'PoE 1 Flask workbench should hide Corrupted Implicits section when 0 corrupted families exist');
      await checkOverflow('poe1 flask workbench');
      evidence.poe1CorruptCount = corruptOpt1.count;
    }

    if (gameFilter !== 'poe1') {
      // Part 2: PoE 2 zh-CN — Abyss Jewellery Suffix + Fractured/Desecrated + Corrupted Implicit + Unique Workbench + Simulator Base Filter
      const poe2Xml = [
        '<PathOfBuilding2>',
        '  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" ascendancyName="Stormweaver"/>',
        '  <Tree activeSpec="1"><Spec title="1.0" treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="1" nodes="54447"/></Tree>',
        '  <Items activeItemSet="1">',
        '    <Item id="1">',
        'Rarity: UNIQUE',
        'Astramentis',
        'Stellar Amulet',
        'Implicits: 1',
        '{tags:attribute}+6 to all Attributes',
        '{tags:attribute}+75 to all Attributes',
        '-4 Physical Damage taken from Attack Hits',
        '    </Item>',
        '    <ItemSet id="1">',
        '      <Slot name="Amulet" itemId="1"/>',
        '    </ItemSet>',
        '  </Items>',
        '  <Skills/><Config/><Notes/>',
        '</PathOfBuilding2>',
      ].join('\n');
      const poe2Code = deflateSync(poe2Xml).toString('base64url');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${poe2Code}` });
      await waitForBrowser(
        cdp,
        `Boolean(${state} && ${state}.build?.game === 'poe2' && ${state}.build?.equippedSlots?.includes('Amulet') && !${state}.dataLoading && ${state}.calcReady)`,
        'PoE 2 zh-CN craft audit build ready',
      );
      await cdpClick(cdp, viewport, navButton('装备'), 'Open PoE 2 Items tab (zh-CN)');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="equipment-slot-Ring 1"]'))`, 'PoE 2 Ring 1 slot visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Ring 1"] span')`, 'Select PoE 2 Ring 1');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-slot-pool-suffix-0"]'))`,
        'PoE 2 Ring 1 Rare Workbench ready',
      );
      // Verify Abyss Jewellery suffixes recovered in Round 1 and auto-enable Desecrated toggle
      const abyssCount = await cdp.evaluate(`(() => {
      const opt = Array.from(document.querySelectorAll('[data-testid="workbench-slot-pool-suffix-0"] option')).find(o => o.value === 'abyss');
      const m = (opt?.textContent || '').match(/\\((\\d+)\\)/);
      return m ? Number(m[1]) : 0;
    })()`);
      assert(abyssCount > 0, `Expected PoE 2 Ring Abyss suffixes > 0, got ${abyssCount}`);
      await setSelect('[data-testid="workbench-slot-pool-suffix-0"]', 'abyss');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-slot-picker-suffix-0"]')`, 'Open PoE 2 Ring Abyss suffix picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button'))`, 'PoE 2 Ring Abyss suffix options visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick PoE 2 Ring Abyss suffix');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-toggle-desecrated-suffix-0"]')?.getAttribute('aria-pressed') === 'true'`,
        'Desecrated toggle auto-activated on Abyss suffix',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-toggle-fractured-suffix-0"]')`, 'Enable Fractured toggle on Ring suffix');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="workbench-toggle-fractured-suffix-0"]')?.getAttribute('aria-pressed') === 'true'`,
        'Fractured toggle active on Ring suffix',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-corrupted-picker"]')`, 'Open PoE 2 Ring corrupted implicit picker');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button'))`, 'PoE 2 Ring corrupted implicit visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-affix-submenu"] div.overflow-y-auto button')`, 'Pick PoE 2 Ring corrupted implicit');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="workbench-affix-submenu"]')`, 'PoE 2 Ring corrupted picker closed');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="workbench-equip-btn"]:not([disabled])'))`,
        'PoE 2 Ring 1 Craft & Equip button enabled',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="workbench-equip-btn"]')`, 'Equip crafted PoE 2 Ring 1');
      await waitForBrowser(
        cdp,
        `(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build; const id = b?.equipped?.['Ring 1']; const it = id ? b.items?.[id] : null; return Boolean(it && it.corrupted && it.implicits?.length >= 2 && it.modLines?.some(m => m.desecrated && m.fractured)); })()`,
        'Equipped PoE 2 Ring 1 preserves base implicit + corrupted enchant + desecrated & fractured flags',
      );
      await checkOverflow('poe2 rare workbench ring zh-CN');

      // Select PoE 2 Unique Amulet -> verify Unique Workbench Double Corrupt & zero raw markup
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Amulet"] span')`, 'Select PoE 2 Unique Amulet');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="unique-workbench"]') && document.querySelector('[data-testid="unique-corruption-mode-double"]'))`,
        'PoE 2 Unique Workbench Double Corrupt ready',
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="unique-corruption-mode-double"]')`, 'Switch PoE 2 Unique to Twice Corrupted');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="unique-enchant-1"]'))`, 'PoE 2 Unique 2nd corrupt enchant dropdown visible');
      const uniqueText = await cdp.evaluate(`document.querySelector('[data-testid="unique-workbench"]')?.innerText || ''`);
      assert(!/\[[^|\]]+\|[^\]]+\]/.test(uniqueText), `Raw PoE 2 markup leaked in Unique Workbench: ${uniqueText.slice(0, 200)}`);
      await checkOverflow('poe2 unique workbench twice corrupted');

      // Open PoE 2 Crafting Simulator -> verify Ring placeholder & Transcendent Limb filtered out
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="nav-craft"]')`, 'Open PoE 2 Crafting Simulator');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-base-select"]'))`, 'Crafting Simulator base selector ready');
      await setSelect('[data-testid="craft-slot-select"]', 'Ring 1');
      await waitForBrowser(cdp, `document.querySelector('[data-testid="craft-slot-select"]')?.value === 'Ring 1'`, 'Crafting Simulator slot switched to Ring 1');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-base-select"]')`, 'Open Crafting Simulator Ring base dropdown');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-base-dropdown"]'))`, 'Crafting Simulator Ring dropdown open');
      const hasRingPlaceholder = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="craft-base-option-Ring"]'))`);
      assert(!hasRingPlaceholder, 'Crafting Simulator Ring dropdown must filter out placeholder base "Ring"');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-base-select"]')`, 'Close Crafting Simulator Ring base dropdown');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="craft-base-dropdown"]')`, 'Crafting Simulator Ring dropdown closed');
      await setSelect('[data-testid="craft-slot-select"]', 'Weapon 1');
      await waitForBrowser(cdp, `document.querySelector('[data-testid="craft-slot-select"]')?.value === 'Weapon 1'`, 'Crafting Simulator slot switched to Weapon 1');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="craft-base-select"]')`, 'Open Crafting Simulator Weapon 1 dropdown');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="craft-base-dropdown"]'))`, 'Crafting Simulator Weapon 1 dropdown open');
      const hasTranscendentLimb = await cdp.evaluate(`Boolean(document.querySelector('[data-testid="craft-base-option-Transcendent Limb"]'))`);
      assert(!hasTranscendentLimb, 'Crafting Simulator Weapon 1 dropdown must filter out hidden base "Transcendent Limb"');
      await checkOverflow('poe2 crafting simulator base filter');
      evidence.poe2RingAbyssCount = abyssCount;
    }

    return evidence;
  });
}

async function verifyIssue67And68JewelSocketsAndHydration(port, viewport, gameFilter) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const state = 'window.__WEBPOB_STATE__?.()';
    const assert = (cond, msg) => {
      if (!cond) throw new Error(msg);
    };
    const checkOverflow = async (label) => {
      await inspectFunctionalTab(cdp, `Issue67_68 ${label} ${viewport.name}`, issues);
      const ov = await cdp.evaluate(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
      assert(ov.sw <= ov.cw, `Horizontal overflow in ${label} (${viewport.name}): ${ov.sw} > ${ov.cw}`);
    };
    const setSelect = async (selector, value) => {
      await cdp.evaluate(`(async () => {
        const sel = document.querySelector(${JSON.stringify(selector)});
        if (!sel) throw new Error('Missing select: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, ${JSON.stringify(String(value))});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
    };
    const setNumberInput = async (selector, value) => {
      await cdp.evaluate(`(async () => {
        const inp = document.querySelector(${JSON.stringify(selector)});
        if (!inp) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(String(value))});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
    };

    const evidence = {};
    if (gameFilter !== 'poe1') {
      // Part 1: PoE 2 Lv.1 0-allocated-socket build with 1 unequipped Rare Sapphire in Build Stash (zh-CN)
      const poe2Xml = [
        '<PathOfBuilding2>',
        '  <Build level="1" targetVersion="1_0" className="Sorceress" ascendClassName="None"/>',
        '  <Tree activeSpec="1"><Spec title="1.0" treeVersion="1_0" classId="2" ascendClassId="0" nodes=""/></Tree>',
        '  <Items activeItemSet="1">',
        '    <Item id="1">',
        'Rarity: RARE',
        'Stash Spark',
        'Sapphire',
        'Implicits: 0',
        '10% increased Spell Damage',
        '3% increased Cast Speed',
        '    </Item>',
        '    <ItemSet id="1"/>',
        '  </Items>',
        '  <Skills activeSkillSet="1"><SkillSet id="1"/></Skills>',
        '</PathOfBuilding2>',
      ].join('\n');
      const poe2Code = deflateSync(Buffer.from(poe2Xml)).toString('base64url');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${poe2Code}` });
      await waitForBrowser(
        cdp,
        `Boolean(${state} && ${state}.build?.game === 'poe2' && !${state}.dataLoading && ${state}.calcReady)`,
        'PoE 2 0-socket build ready',
      );
      await cdpClick(cdp, viewport, navButton('装备'), 'Open PoE 2 Items tab (0 sockets)');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="jump-to-jewels-btn"]') && document.querySelector('[data-testid="paperdoll-jewel-empty-cta"]') && document.querySelector('[data-testid="items-jewel-empty-onboarding"]') && document.querySelector('[data-testid^="stash-jewel-target-select-"]') && document.querySelector('[data-testid^="stash-socket-jewel-btn-"]:not([disabled])'))`,
        'PoE 2 0-socket entrypoints, onboarding & stash target picker visible',
      );
      await checkOverflow('poe2 items 0-socket onboarding');

      // Open PoE 2 Jewel Workshop directly from 0-socket onboarding -> allocate + socket Heroic Tragedy seed 250
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="items-empty-open-poe2-workshop"]')`, 'Open PoE 2 workshop from 0-socket setup');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-jewel-workshop-modal"]'))`, 'PoE 2 workshop modal open');
      const targetSocket = await cdp.evaluate(`Number(document.querySelector('[data-testid="poe2-workshop-socket"]')?.value || 0)`);
      assert(targetSocket > 0, `Expected non-zero reachable unallocated target socket, got ${targetSocket}`);
      await setSelect('[data-testid="poe2-workshop-kind"]', 'Heroic Tragedy');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="poe2-workshop-seed"]'))`, 'Heroic Tragedy seed input ready');
      await setNumberInput('[data-testid="poe2-workshop-seed"]', '250');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="poe2-workshop-worker-preview"]')?.dataset.ready === 'true' && !document.querySelector('[data-testid="poe2-workshop-equip"]')?.disabled`,
        'Heroic Tragedy +N pts preview ready',
        60_000,
      );
      const allocBtnText = await cdp.evaluate(`document.querySelector('[data-testid="poe2-workshop-equip"]')?.textContent || ''`);
      assert(allocBtnText.includes('(+'), `Expected +N pts equip CTA on unallocated socket, got: ${allocBtnText}`);
      await checkOverflow('poe2 workshop unallocated preview');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-workshop-equip"]')`, 'Allocate path & socket Heroic Tragedy 250');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="poe2-jewel-workshop-modal"]') && Boolean(${state}?.build?.socketedJewels?.[${targetSocket}]) && ${state}?.calcReady`,
        'Heroic Tragedy 250 allocated & socketed',
      );
      const firstEquipState = await cdp.evaluate(`(() => {
      const b = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build;
      const itemId = b?.tree?.socketedJewels?.[${targetSocket}];
      return {
        allocated: b?.tree?.allocatedNodeIds?.includes(${targetSocket}),
        allocatedCount: b?.tree?.allocatedNodeIds?.length || 0,
        itemId,
        itemCount: Object.keys(b?.items || {}).length,
        explicits: b?.items?.[itemId]?.explicits || [],
      };
    })()`);
      assert(firstEquipState.allocated && firstEquipState.allocatedCount > 1, `Expected shortest path allocated to ${targetSocket}`);
      assert(firstEquipState.explicits.some((l) => l.includes('250')), `Expected seed 250 on equipped jewel, got ${JSON.stringify(firstEquipState.explicits)}`);

      // Switch to Tree tab -> verify HUD jewel sockets pill -> open jump drawer -> reopen socket -> verify Issue #68 hydration & in-place update to seed 300
      await cdpClick(cdp, viewport, navButton('天赋树'), 'Switch to PoE 2 Tree tab');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tree-hud-jewel-sockets-btn"]'))`, 'Tree HUD jewel sockets button visible');
      await checkOverflow('poe2 tree hud jewel pill');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="tree-hud-jewel-sockets-btn"]')`, 'Open Tree jewel sockets jump drawer');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="tree-jump-jewel-action-${targetSocket}"]'))`, 'Jump drawer jewel action visible');
      await checkOverflow('poe2 tree jewel jump drawer');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="tree-jump-jewel-action-${targetSocket}"]')`, 'Reopen equipped Heroic Tragedy from jump drawer');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="poe2-jewel-workshop-modal"]') && document.querySelector('[data-testid="poe2-workshop-hydration-badge"]') && document.querySelector('[data-testid="poe2-workshop-seed"]'))`,
        'Reopened workshop hydrated equipped Heroic Tragedy',
      );
      const hydrated = await cdp.evaluate(`({
      kind: document.querySelector('[data-testid="poe2-workshop-kind"]')?.value,
      seed: document.querySelector('[data-testid="poe2-workshop-seed"]')?.value,
      badge: document.querySelector('[data-testid="poe2-workshop-hydration-badge"]')?.textContent || '',
    })`);
      assert(hydrated.kind === 'Heroic Tragedy' && hydrated.seed === '250', `Expected hydrated Heroic Tragedy seed 250, got ${JSON.stringify(hydrated)}`);
      assert(hydrated.badge.includes('正在编辑当前插槽已镶嵌珠宝'), `Expected equipped hydration badge, got ${hydrated.badge}`);
      await setNumberInput('[data-testid="poe2-workshop-seed"]', '300');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="poe2-workshop-worker-preview"]')?.dataset.ready === 'true' && !document.querySelector('[data-testid="poe2-workshop-equip"]')?.disabled`,
        'Updated seed 300 preview ready',
        60_000,
      );
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-workshop-equip"]')`, 'Update Heroic Tragedy to seed 300 in place');
      await waitForBrowser(
        cdp,
        `!document.querySelector('[data-testid="poe2-jewel-workshop-modal"]') && JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build?.items?.[${JSON.stringify(firstEquipState.itemId)}]?.explicits?.some((l) => l.includes('300'))`,
        'Heroic Tragedy updated to seed 300 in place',
      );
      const afterUpdateState = await cdp.evaluate(`(() => {
      const b = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build;
      return {
        itemId: b?.tree?.socketedJewels?.[${targetSocket}],
        itemCount: Object.keys(b?.items || {}).length,
      };
    })()`);
      assert(afterUpdateState.itemId === firstEquipState.itemId, `Expected in-place ID reuse (${firstEquipState.itemId}), got ${afterUpdateState.itemId}`);
      assert(afterUpdateState.itemCount === firstEquipState.itemCount, `Expected zero orphaned stash duplicates (${firstEquipState.itemCount}), got ${afterUpdateState.itemCount}`);
      evidence.targetSocket = targetSocket;
    }

    if (gameFilter !== 'poe2') {
      // Part 2: PoE 1 3.30 zh-TW — 0-socket allocation, Timeless seed 12345 -> reopen hydration -> 1-click exact seed update to 15000 in place
      const poe1Xml = [
        '<PathOfBuilding>',
        '  <Build level="90" className="Witch" ascendClassName="None"/>',
        '  <Tree activeSpec="1"><Spec title="3.30" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>',
        '  <Items activeItemSet="1"><ItemSet id="1"/></Items>',
        '  <Skills activeSkillSet="1"><SkillSet id="1"/></Skills>',
        '</PathOfBuilding>',
      ].join('\n');
      const poe1Code = deflateSync(Buffer.from(poe1Xml)).toString('base64url');
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW#pob=${poe1Code}` });
      await waitForBrowser(
        cdp,
        `Boolean(${state} && ${state}.build?.game === 'poe1' && !${state}.dataLoading && ${state}.calcReady)`,
        'PoE 1 zh-TW 0-socket build ready',
      );
      await cdpClick(cdp, viewport, navButton('裝備'), 'Open PoE 1 Items tab (zh-TW)');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="items-jewel-empty-onboarding"] [data-testid^="items-allocate-jewel-socket-"]'))`,
        'PoE 1 zh-TW 0-socket onboarding ready',
      );
      const onboardingTextTw = await cdp.evaluate(`document.querySelector('[data-testid="items-jewel-sockets-section"]')?.innerText || ''`);
      assert(!/[宝点镶选开]/.test(onboardingTextTw), `Simplified Chinese leaked in PoE 1 zh-TW jewel onboarding: ${onboardingTextTw}`);
      await checkOverflow('poe1 items zh-TW 0-socket onboarding');
      const poe1SocketId = await cdp.evaluate(`(() => {
      const btn = document.querySelector('[data-testid^="items-allocate-jewel-socket-"]');
      return Number((btn?.getAttribute('data-testid') || '').replace('items-allocate-jewel-socket-', ''));
    })()`);
      assert(poe1SocketId > 0, `Expected reachable PoE 1 jewel socket, got ${poe1SocketId}`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="items-allocate-jewel-socket-${poe1SocketId}"]')`, 'Allocate nearest PoE 1 jewel socket');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="jewel-socket-timeless-btn-${poe1SocketId}"]'))`, 'PoE 1 jewel row Timeless button visible');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-timeless-btn-${poe1SocketId}"]')`, 'Open PoE 1 Timeless Finder');
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="timeless-finder-modal"][data-initial-synced="true"]') && document.querySelector('[data-testid="timeless-jewel-select"]'))`,
        'PoE 1 Timeless Finder synced',
      );
      await setSelect('[data-testid="timeless-jewel-select"]', 'lethalPride');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-conqueror-select"] option[value="Kaom"]'))`, 'Kaom conqueror loaded');
      await setSelect('[data-testid="timeless-conqueror-select"]', 'Kaom');
      await setNumberInput('[data-testid="timeless-exact-seed-input"]', '12345');
      // P2-8 browser regression: close without searching/applying -> reopen empty socket -> draft restored
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-finder-modal"] button[aria-label="關閉"]')`, 'Close Timeless Finder without submitting');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="timeless-finder-modal"]')`, 'Timeless Finder closed with unsent draft');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-timeless-btn-${poe1SocketId}"]')`, 'Reopen empty PoE 1 socket to verify unsent draft');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="timeless-finder-modal"]')?.dataset.initialSynced === 'true' && document.querySelector('[data-testid="timeless-exact-seed-input"]')?.value === '12345' && document.querySelector('[data-testid="timeless-conqueror-select"]')?.value === 'Kaom'`,
        'PoE 1 Timeless Finder restored unsent draft 12345 on empty socket',
      );
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-apply-exact-seed"]:not([disabled])'))`, '1-click Apply Exact Seed 12345 enabled');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-apply-exact-seed"]')`, 'Apply exact seed 12345');
      await waitForBrowser(
        cdp,
        `Boolean(${state}?.build?.socketedJewels?.[${poe1SocketId}]) && ${state}?.calcReady`,
        'PoE 1 Lethal Pride 12345 socketed',
      );
      const poe1FirstId = await cdp.evaluate(`JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build?.tree?.socketedJewels?.[${poe1SocketId}]`);
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-finder-modal"] button[aria-label="關閉"]')`, 'Close PoE 1 Timeless Finder');
      await waitForBrowser(cdp, `!document.querySelector('[data-testid="timeless-finder-modal"]')`, 'PoE 1 Timeless Finder closed');

      // Reopen equipped PoE 1 Timeless Jewel -> verify seed 12345 & Kaom hydrated -> update directly to 15000 in place
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="jewel-socket-timeless-btn-${poe1SocketId}"]')`, 'Reopen equipped PoE 1 Lethal Pride');
      await waitForBrowser(
        cdp,
        `document.querySelector('[data-testid="timeless-finder-modal"]')?.dataset.initialSynced === 'true' && document.querySelector('[data-testid="timeless-exact-seed-input"]')?.value === '12345'`,
        'PoE 1 Timeless Finder re-hydrated seed 12345',
      );
      const poe1Hydrated = await cdp.evaluate(`({
      jewel: document.querySelector('[data-testid="timeless-jewel-select"]')?.value,
      conq: document.querySelector('[data-testid="timeless-conqueror-select"]')?.value,
      seed: document.querySelector('[data-testid="timeless-exact-seed-input"]')?.value,
    })`);
      assert(poe1Hydrated.jewel === 'lethalPride' && poe1Hydrated.conq === 'Kaom' && poe1Hydrated.seed === '12345', `Unexpected PoE 1 Timeless hydration: ${JSON.stringify(poe1Hydrated)}`);
      await setNumberInput('[data-testid="timeless-exact-seed-input"]', '15000');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-apply-exact-seed"]')`, 'Update PoE 1 Lethal Pride to seed 15000 in place');
      await waitForBrowser(
        cdp,
        `JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build?.items?.[${JSON.stringify(poe1FirstId)}]?.explicits?.some((l) => l.includes('15000'))`,
        'PoE 1 Lethal Pride updated to 15000 in place',
      );
      const poe1FinalCount = await cdp.evaluate(`Object.keys(JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build?.items || {}).length`);
      assert(poe1FinalCount === 1, `Expected 1 PoE 1 item (zero orphaned stash duplicates), got ${poe1FinalCount}`);
      // P1-2 browser regression: switching jewel family to Militant Faith preserves Lethal Pride in Build Stash
      await setSelect('[data-testid="timeless-jewel-select"]', 'militantFaith');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="timeless-conqueror-select"] option[value="Dominus"]'))`, 'Dominus conqueror loaded');
      await setSelect('[data-testid="timeless-conqueror-select"]', 'Dominus');
      await setNumberInput('[data-testid="timeless-exact-seed-input"]', '4100');
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="timeless-apply-exact-seed"]')`, 'Replace Lethal Pride with Militant Faith 4100');
      await waitForBrowser(
        cdp,
        `(() => { const b = JSON.parse(localStorage.getItem('webpob_state_v1') || '{}')?.build; const id = b?.tree?.socketedJewels?.[${poe1SocketId}]; return id && id !== ${JSON.stringify(poe1FirstId)} && b?.items?.[${JSON.stringify(poe1FirstId)}]?.name === 'Lethal Pride'; })()`,
        'Militant Faith minted new ID while preserving displaced Lethal Pride in stash',
      );
      await checkOverflow('poe1 timeless finder zh-TW hydrated');
      evidence.poe1SocketId = poe1SocketId;
    }

    return evidence;
  });
}

async function verifyIssue69To71EternalDamnationAndPenetration(port, viewport) {
  return functionalViewport(port, viewport, async (cdp, issues) => {
    const assert = (cond, msg) => {
      if (!cond) issues.push(msg);
    };
    const checkOverflow = async (label) => {
      const ov = await cdp.evaluate(`({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      })`);
      if (ov.sw > ov.cw) {
        issues.push(`${label}: horizontal overflow scrollWidth=${ov.sw} > clientWidth=${ov.cw}`);
      }
    };
    const setSelect = async (selector, value) => {
      await cdp.evaluate(`(async () => {
        const sel = document.querySelector(${JSON.stringify(selector)});
        if (!sel) throw new Error('Missing select: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, ${JSON.stringify(String(value))});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
    };
    const state = `window.__WEBPOB_STATE__?.()`;

    const checkAmulet = async (locale, name, stat) => {
      const slot = visible('[data-testid="equipment-slot-Amulet"]');
      await waitForBrowser(cdp, `Boolean(${slot})`, `Amulet slot visible (${locale})`);
      await cdpClick(cdp, viewport, slot, 'Select Amulet slot');
      const detail = await waitForBrowser(cdp, `(() => {
        const panel = document.querySelector('[data-testid="items-workspace-split"] .pob-panel');
        if (!panel?.innerText.includes(${JSON.stringify(name)})) return null;
        const row = Array.from(panel.querySelectorAll('span'))
          .find(el => el.getClientRects().length && el.innerText.includes(${JSON.stringify(stat)}))?.parentElement;
        return row && {
          text: panel.innerText,
          flagged: Boolean(panel.querySelector('[data-testid="unparsed-mod-badge"]') ||
            row.matches('.unparsed, .unsupported, .text-zinc-500') ||
            row.querySelector('.unparsed, .unsupported, .text-zinc-500')),
        };
      })()`, `Localized Eternal Damnation modifier on the selected amulet (${locale})`);
      assert(!detail.flagged && !/未解析|未识别|未識別|未支援|不支持|Unparsed|Unsupported/i.test(detail.text),
        `Unparsed modifier on the Eternal Damnation card (${locale}): ${detail.text}`);
      assert(!detail.text.includes('Gain additional Elemental Damage Reduction'),
        `Raw English Eternal Damnation line leaked on ItemsTab (${locale})`);
      await checkOverflow(`poe1 items eternal damnation ${locale}`);
    };
    const checkAmuletCoverage = async (locale) => {
      // ModBadges shows item metadata only. Calcs renders coverage.unparsedMods expanded by default.
      const coverage = await waitForBrowser(cdp, `(() => {
        const panel = document.querySelector('[data-testid="calcs-mod-coverage"]');
        if (!panel || !${state}?.calcReady) return null;
        const counts = panel.innerText.match(/(\\d+)\\/(\\d+)/);
        if (!counts || !Number(counts[2])) return null;
        const all = panel.innerText.match(/全部\\s*\\((\\d+)\\)/);
        return { text: panel.innerText, complete: counts[1] === counts[2] || Number(all?.[1]) > 0 };
      })()`, `Modifier parse coverage (${locale})`);
      assert(coverage.complete && !/项链|項鍊|Amulet|永恒诅咒|永恆的?詛咒|Eternal Damnation/i.test(coverage.text),
        `Expected coverage with no unparsed Amulet modifiers (${locale}): ${coverage.text}`);
    };

    const expandCold = async () => {
      const row = `document.querySelector('[data-testid="calcs-mitigation-row-cold"]')`;
      const expanded = `${row}?.querySelector('button')?.getAttribute('aria-expanded')`;
      if (await waitForBrowser(cdp, expanded, 'Cold mitigation row ready') === 'false') {
        await cdpClick(cdp, viewport, row, 'Expand Cold mitigation row');
        await waitForBrowser(cdp, `${expanded} === 'true'`, 'Cold mitigation expanded');
      }
    };

    // Reproduces Issues #69, #70 & #71: PoE 1 3_30 Juggernaut with Eternal Damnation (74% Chaos Res -> +37% Ele DR),
    // 12 Endurance Charges (+48% Ele DR) + Unrelenting (+12% Ele DR) -> 97% uncapped -> 90% capped,
    // 90% Fire/Cold/Lightning Res, and legacy uber_maven_memory_game share carrying stale 15% tri-ele pen.
    const xml = [
      '<PathOfBuilding>',
      '  <Build level="100" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1"/>',
      '  <Tree activeSpec="1"><Spec title="Jugg" treeVersion="3_30" classId="1" ascendClassId="1" nodes="47175,17765,49153,1734,23972,56789,51998,53816"/></Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1">',
      '    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">',
      '      <Gem gemId="Metadata/Items/Gems/SkillGemShieldCrush" skillId="ShieldCrush" nameSpec="Shield Crush" level="20" quality="0" enabled="true"/>',
      '    </Skill>',
      '  </SkillSet></Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">',
      'Rarity: UNIQUE',
      'Eternal Damnation',
      'Agate Amulet',
      'Implicits: 1',
      '+20 to Strength and Intelligence',
      '+59 to maximum Mana',
      '+13% to Chaos Resistance',
      '-5% to all maximum Resistances',
      'Gain additional Elemental Damage Reduction equal to half your Chaos Resistance',
      '    </Item>',
      '    <Item id="2">',
      'Rarity: UNIQUE',
      'The Brass Dome',
      'Gladiator Plate',
      'Quality: 20',
      'Implicits: 0',
      '380% increased Armour',
      '+5% to all maximum Elemental Resistances',
      'Strength provides no bonus to Maximum Life',
      'Take no Extra Damage from Critical Strikes',
      '    </Item>',
      '    <Item id="3">',
      'Rarity: RARE',
      'Bastion Crown',
      'Eternal Burgonet',
      'Quality: 20',
      'Implicits: 0',
      '+120 to maximum Life',
      '+180% to all Elemental Resistances',
      '+121% to Chaos Resistance',
      '+8 to Maximum Endurance Charges',
      '    </Item>',
      '    <ItemSet id="1">',
      '      <Slot name="Amulet" itemId="1"/>',
      '      <Slot name="Body Armour" itemId="2"/>',
      '      <Slot name="Helmet" itemId="3"/>',
      '    </ItemSet>',
      '  </Items>',
      '  <Config activeConfigSet="1"><ConfigSet id="1">',
      '    <Input name="enemyLevel" number="85"/>',
      '    <Input name="enemyIsBoss" string="Uber"/>',
      '    <Input name="useEnduranceCharges" boolean="true"/>',
      '    <Input name="bossSkillPreset" string="uber_maven_memory_game"/>',
      '    <Input name="enemyDamageType" string="Spell"/>',
      '    <Input name="enemyPhysicalDamage" number="0"/>',
      '    <Input name="enemyFireDamage" number="34000"/>',
      '    <Input name="enemyColdDamage" number="34000"/>',
      '    <Input name="enemyLightningDamage" number="34000"/>',
      '    <Input name="enemyChaosDamage" number="0"/>',
      '    <Input name="enemyFirePen" number="15"/>',
      '    <Input name="enemyColdPen" number="15"/>',
      '    <Input name="enemyLightningPen" number="15"/>',
      '    <Input name="customMods" string="+15% to all maximum Elemental Resistances',
      '+4% to maximum Chaos Resistance"/>',
      '  </ConfigSet></Config>',
      '</PathOfBuilding>',
    ].join('\n');
    const pobCode = deflateSync(Buffer.from(xml)).toString('base64url');

    // Part 1: zh-CN — ItemsTab Eternal Damnation stat localization + CalcsTab 0%-pen reconciliation, Eternal Damnation +37% DR & Shaper Ball 25% pen provenance
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${pobCode}` });
    await waitForBrowser(
      cdp,
      `Boolean(${state} && ${state}.build?.game === 'poe1' && !${state}.dataLoading && ${state}.calcReady)`,
      'PoE 1 Juggernaut Eternal Damnation build ready (zh-CN)',
    );
    await settledCalcSnapshot(cdp);

    await cdpClick(cdp, viewport, navButton('装备'), 'Open PoE 1 Items tab (zh-CN)');
    await checkAmulet('zh-CN', '永恒诅咒', '获得等同于你混沌抗性一半的额外元素伤害减免');

    await cdpClick(cdp, viewport, navButton('计算明细'), 'Open PoE 1 Calcs tab (zh-CN)');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="calcs-boss-preset-select"]') && document.querySelector('[data-testid="calcs-mitigation-layers"]'))`,
      'Calcs DefenceMitigationPanel ready (zh-CN)',
    );
    await checkAmuletCoverage('zh-CN');
    const presetCheck = await cdp.evaluate(`({
      preset: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      atziriLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option[value="uber_atziri_flameblast"]')?.textContent?.trim() || '',
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      telemetry: document.querySelector('[data-testid="calcs-ehp-telemetry"]')?.innerText || '',
      ehpText: document.querySelector('[data-testid="calcs-ehp"]')?.innerText || '',
      ehpNum: ${state}?.calc?.effectiveHitPool ?? 0,
      hasPenEq: Boolean(document.querySelector('[data-testid="calcs-penetration-equation"]')),
      fireOpen: document.querySelector('[data-testid="calcs-mitigation-row-fire"] button')?.getAttribute('aria-expanded') === 'true',
    })`);
    assert(presetCheck.preset === 'uber_maven_memory_game', `Expected uber_maven_memory_game preset, got ${presetCheck.preset}`);
    assert(Number.isFinite(presetCheck.ehpNum) && presetCheck.ehpNum > 0,
      `Expected positive finite effectiveHitPool on legacy uber_maven_memory_game, got ${presetCheck.ehpNum}`);
    assert(presetCheck.presetLabel.includes('34,000') && presetCheck.waterfall.includes('34,000'),
      `Expected legacy uber_maven_memory_game selector and waterfall to both display 34,000: ${JSON.stringify(presetCheck)}`);
    assert(presetCheck.atziriLabel.includes('39,088') && !presetCheck.atziriLabel.includes('24,430'),
      `Expected Uber Atziri option label to include ×1.6 Alluring Abyss 39,088 Fire, got ${presetCheck.atziriLabel}`);
    assert(presetCheck.telemetry.includes('无法格挡') && presetCheck.telemetry.includes('无法躲避') && presetCheck.telemetry.includes('无法压制'),
      `Expected legacy uber_maven_memory_game restrictions in telemetry, got ${presetCheck.telemetry}`);
    assert(!presetCheck.hasPenEq && !presetCheck.waterfall.includes('穿透 15%'), `Stale 15% penetration leaked on uber_maven_memory_game: ${presetCheck.waterfall}`);
    assert(presetCheck.waterfall.includes('抗性 90%'), `Expected 90% effective resistance on uber_maven_memory_game waterfall, got ${presetCheck.waterfall}`);

    if (!presetCheck.fireOpen) {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="calcs-mitigation-row-fire"]')`, 'Expand Fire mitigation row');
    }
    await waitForBrowser(
      cdp,
      `document.querySelector('[data-testid="calcs-mitigation-layers"]')?.innerText.includes('永恒诅咒')`,
      'Fire mitigation details show Eternal Damnation provenance',
    );
    const layersTextCn = await cdp.evaluate(`document.querySelector('[data-testid="calcs-mitigation-layers"]')?.innerText || ''`);
    assert(layersTextCn.includes('永恒诅咒') && layersTextCn.includes('+37%'), `Expected 永恒诅咒 +37% in Additional DR breakdown, got: ${layersTextCn}`);
    assert(layersTextCn.includes('灭无赦') && layersTextCn.includes('+12%'), `Expected 灭无赦 +12% in Additional DR breakdown, got: ${layersTextCn}`);
    assert(layersTextCn.includes('耐力球 (12)') && layersTextCn.includes('+48%'), `Expected 耐力球 (12) +48% in Additional DR breakdown, got: ${layersTextCn}`);
    assert(layersTextCn.includes('未封顶合计 97% → 封顶 90%'), `Expected 97% -> 90% DR cap readout, got: ${layersTextCn}`);
    assert(layersTextCn.includes('总减伤 90%（上限 90%）'), `Expected 总减伤 90%（上限 90%）, got: ${layersTextCn}`);
    await checkOverflow('poe1 calcs eternal damnation uber_maven_memory_game zh-CN');

    // Verify legacy 34,000×3 EHP matches fresh 40,820×3 EHP (pre-conversion 1/4 scaling, no 4× inflation)
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'default');
    await settledCalcSnapshot(cdp);
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'uber_maven_memory_game');
    await settledCalcSnapshot(cdp);
    const refreshedMaven = await cdp.evaluate(`({
      label: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      ehpNum: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(Number.isFinite(refreshedMaven.ehpNum) && refreshedMaven.ehpNum > 0 && refreshedMaven.label.includes('40,820') && refreshedMaven.ehpNum === presetCheck.ehpNum,
      `Expected legacy 34,000×3 EHP (${presetCheck.ehpNum}) to match fresh 40,820×3 EHP (${refreshedMaven.ehpNum}), label=${refreshedMaven.label}`);

    // Switch Boss Skill Preset to Shaper Ball (25% Cold Pen) -> verify waterfall, table & expanded penetration equation + source
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'shaper_ball');
    await waitForBrowser(
      cdp,
      `document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText.includes('有效抗性 65%（面板 90% − 穿透 25%）')`,
      'Shaper Ball 25% Cold Penetration reflected in waterfall',
    );
    await expandCold();
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="calcs-penetration-equation"]') && document.querySelector('[data-testid="calcs-penetration-source"]'))`,
      'Cold penetration equation & source rendered',
    );
    const shaperPen = await cdp.evaluate(`({
      coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
      eq: document.querySelector('[data-testid="calcs-penetration-equation"]')?.innerText || '',
      src: document.querySelector('[data-testid="calcs-penetration-source"]')?.innerText || '',
    })`);
    assert(shaperPen.coldRow.includes('90%') && shaperPen.coldRow.includes('穿透 25%') && shaperPen.coldRow.includes('有效 65%'), `Unexpected Cold row resist text: ${shaperPen.coldRow}`);
    assert(shaperPen.eq.includes('面板抗性 90% − 穿透 25% = 有效抗性 65%（抗性倍率 ×0.35）'), `Unexpected penetration equation: ${shaperPen.eq}`);
    assert(shaperPen.src.includes('穿透来源：首领技能预设「塑界者冰球」'), `Unexpected penetration source: ${shaperPen.src}`);
    await checkOverflow('poe1 calcs shaper_ball penetration zh-CN');

    await cdpClick(cdp, viewport, navButton('配置'), 'Open Configuration after Shaper Ball');
    await waitForBrowser(cdp, `document.querySelector('[data-testid="config-enemy-type"]')?.value === 'Pinnacle'`,
      'Shaper Ball set the enemy tier to Pinnacle');
    await setSelect('[data-testid="config-enemy-type"]', 'None');
    await waitForBrowser(cdp, `document.querySelector('[data-testid="config-enemy-type"]')?.value === 'None'`,
      'Enemy Type changed to None');
    await settledCalcSnapshot(cdp);
    await checkOverflow('poe1 config enemy type None zh-CN');
    await cdpClick(cdp, viewport, navButton('计算明细'), 'Reopen Calcs after clearing the boss tier');
    await expandCold();
    const cleared = await cdp.evaluate(`({
      preset: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      cold: document.querySelector('[data-testid="calcs-mitigation-row-cold"] td:nth-of-type(2) > div')?.innerText || '',
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      hasPenEq: Boolean(document.querySelector('[data-testid="calcs-penetration-equation"]')),
    })`);
    assert(cleared.preset === 'default', `Expected default preset after changing Enemy Type, got ${cleared.preset}`);
    assert(cleared.cold.includes('90%') && !cleared.cold.includes('穿透') && !cleared.hasPenEq && !cleared.waterfall.includes('穿透 25%'),
      `Expected 0% Cold penetration after changing Enemy Type to None: ${JSON.stringify(cleared)}`);
    await checkOverflow('poe1 calcs enemy type None zh-CN');

    // Part 2: zh-TW — ItemsTab & CalcsTab Traditional Chinese localization parity
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await waitForBrowser(cdp, `location.href === 'about:blank'`, 'Unload before zh-TW load');
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-TW#pob=${pobCode}` });
    await waitForBrowser(
      cdp,
      `Boolean(${state} && ${state}.locale === 'zh-TW' && !${state}.dataLoading && ${state}.calcReady)`,
      'PoE 1 Juggernaut Eternal Damnation build ready (zh-TW)',
    );
    await cdpClick(cdp, viewport, navButton('裝備'), 'Open PoE 1 Items tab (zh-TW)');
    await checkAmulet('zh-TW', '永恆的詛咒', '獲得等同於你一半混沌抗性的額外元素傷害減免');
    await cdpClick(cdp, viewport, navButton('計算明細'), 'Open PoE 1 Calcs tab (zh-TW)');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="calcs-boss-preset-select"]') && document.querySelector('[data-testid="calcs-mitigation-layers"]'))`,
      'Calcs DefenceMitigationPanel ready (zh-TW)',
    );
    await checkAmuletCoverage('zh-TW');
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'shaper_ball');
    await waitForBrowser(
      cdp,
      `Boolean(document.querySelector('[data-testid="calcs-penetration-source"]')?.innerText.includes('穿透來源：頭目技能預設'))`,
      'zh-TW penetration source rendered',
    );
    const layersTextTw = await cdp.evaluate(`document.querySelector('[data-testid="calcs-mitigation-layers"]')?.innerText || ''`);
    assert(/永恆的?詛咒/.test(layersTextTw) && layersTextTw.includes('總減傷 90%（上限 90%）'), `Unexpected zh-TW Calcs mitigation text: ${layersTextTw}`);
    await checkOverflow('poe1 calcs eternal damnation zh-TW');

    // Part 3: Desktop PoB `presetBossSkills` interactive overrides (Calcs & Config), evaluated labels/categories, reimport parity, Enemy Type cleanup & DoT preset state
    const setNumberInput = async (selector, value) => {
      await cdp.evaluate(`(async () => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (!input) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(String(value))});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
    };
    const makeDesktopXml = (configInner) => [
      '<PathOfBuilding>',
      '  <Build level="100" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1"/>',
      '  <Tree activeSpec="1"><Spec title="Jugg" treeVersion="3_30" classId="1" ascendClassId="1" nodes="47175,17765,49153,1734,23972,56789,51998,53816"/></Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1">',
      '    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">',
      '      <Gem gemId="Metadata/Items/Gems/SkillGemShieldCrush" skillId="ShieldCrush" nameSpec="Shield Crush" level="20" quality="0" enabled="true"/>',
      '    </Skill>',
      '  </SkillSet></Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">',
      'Rarity: UNIQUE',
      'Eternal Damnation',
      'Agate Amulet',
      'Implicits: 1',
      '+20 to Strength and Intelligence',
      '+59 to maximum Mana',
      '+13% to Chaos Resistance',
      '-5% to all maximum Resistances',
      'Gain additional Elemental Damage Reduction equal to half your Chaos Resistance',
      '    </Item>',
      '    <Item id="2">',
      'Rarity: UNIQUE',
      'The Brass Dome',
      'Gladiator Plate',
      'Quality: 20',
      'Implicits: 0',
      '380% increased Armour',
      '+5% to all maximum Elemental Resistances',
      'Strength provides no bonus to Maximum Life',
      'Take no Extra Damage from Critical Strikes',
      '    </Item>',
      '    <Item id="3">',
      'Rarity: RARE',
      'Bastion Crown',
      'Eternal Burgonet',
      'Quality: 20',
      'Implicits: 0',
      '+120 to maximum Life',
      '+180% to all Elemental Resistances',
      '+121% to Chaos Resistance',
      '+8 to Maximum Endurance Charges',
      '    </Item>',
      '    <Item id="4">',
      'Rarity: RARE',
      'Aegis Ward',
      'Pinnacle Tower Shield',
      'Quality: 20',
      'Implicits: 0',
      '+20% Chance to Block',
      '+24% Chance to Block Spell Damage',
      '    </Item>',
      '    <ItemSet id="1">',
      '      <Slot name="Amulet" itemId="1"/>',
      '      <Slot name="Body Armour" itemId="2"/>',
      '      <Slot name="Helmet" itemId="3"/>',
      '      <Slot name="Weapon 2" itemId="4"/>',
      '    </ItemSet>',
      '  </Items>',
      '  <Config activeConfigSet="1"><ConfigSet id="1">',
      '    <Input name="useEnduranceCharges" boolean="true"/>',
      configInner,
      '    <Input name="customMods" string="+15% to all maximum Elemental Resistances',
      '+4% to maximum Chaos Resistance"/>',
      '  </ConfigSet></Config>',
      '</PathOfBuilding>',
    ].join('\n');
    const loadDesktopBuild = async (configInner, label) => {
      const code = deflateSync(Buffer.from(makeDesktopXml(configInner))).toString('base64url');
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await waitForBrowser(cdp, `location.href === 'about:blank'`, `Unload before ${label}`);
      await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${code}` });
      await waitForBrowser(
        cdp,
        `Boolean(${state} && ${state}.build?.game === 'poe1' && !${state}.dataLoading && ${state}.calcReady)`,
        `${label} ready`,
      );
      await settledCalcSnapshot(cdp);
      await cdpClick(cdp, viewport, navButton('计算明细'), `Open Calcs (${label})`);
      await waitForBrowser(
        cdp,
        `Boolean(document.querySelector('[data-testid="calcs-boss-preset-select"]'))`,
        `Calcs simulator ready (${label})`,
      );
    };

    // 3a. Imported Desktop Uber Maven Memory Game -> edit ONLY Fire Pen = 15 in Calcs -> preserves 40,820×3, 0% Cold/Light pen, Spell, 0% block & restrictions, and round-trips through Export/Reimport
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Maven Memory Game"/>',
      'Desktop Uber Maven Memory Game',
    );
    const mavenInitial = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
      categoryDisabled: Boolean(document.querySelector('[data-testid="calcs-hit-category-select"]')?.disabled),
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      telemetry: document.querySelector('[data-testid="calcs-ehp-telemetry"]')?.innerText || '',
      ehp: document.querySelector('[data-testid="calcs-ehp"]')?.innerText || '',
    })`);
    assert(mavenInitial.presetVal === 'desktop:Maven Memory Game' && mavenInitial.presetLabel.includes('40,820'),
      `Expected Desktop Maven Memory Game 40,820 label, got ${JSON.stringify(mavenInitial)}`);
    assert(mavenInitial.categoryVal === 'Spell' && mavenInitial.categoryDisabled,
      `Expected locked Spell category on Desktop Maven Memory Game, got ${JSON.stringify(mavenInitial)}`);
    assert(mavenInitial.telemetry.includes('格挡 0%') && mavenInitial.telemetry.includes('无法格挡') && mavenInitial.telemetry.includes('无法躲避') && mavenInitial.telemetry.includes('无法压制'),
      `Expected Maven Memory Game restrictions & 0% block, got ${mavenInitial.telemetry}`);

    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="calcs-custom-hit-toggle"]')`, 'Open Custom Hit Values');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-custom-pen-fire"]'))`, 'Custom Fire Pen input visible');
    await setNumberInput('[data-testid="calcs-custom-pen-fire"]', '15');
    await settledCalcSnapshot(cdp);
    await waitForBrowser(
      cdp,
      `document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText.includes('有效抗性 75%（面板 90% − 穿透 15%）')`,
      'Maven Memory Game + 15% Fire Pen updated waterfall',
    );
    const verifyMavenEdited = async (stage) => {
      const snap = await cdp.evaluate(`({
        presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
        presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
        categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
        fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
        coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
        lightRow: document.querySelector('[data-testid="calcs-mitigation-row-lightning"]')?.innerText || '',
        telemetry: document.querySelector('[data-testid="calcs-ehp-telemetry"]')?.innerText || '',
        rawInputs: ${state}?.build?.config?.rawInputs,
      })`);
      assert(snap.presetVal === 'desktop:Maven Memory Game' && snap.presetLabel.includes('40,820') && snap.categoryVal === 'Spell',
        `Expected Desktop Maven Memory Game 40,820 / Spell after ${stage}, got ${JSON.stringify(snap)}`);
      assert(snap.fireRow.includes('40,820') && snap.fireRow.includes('穿透 15%') && snap.fireRow.includes('有效 75%'),
        `Expected Fire 40,820 with 15% pen after ${stage}, got ${snap.fireRow}`);
      assert(snap.coldRow.includes('40,820') && !snap.coldRow.includes('穿透') && snap.lightRow.includes('40,820') && !snap.lightRow.includes('穿透'),
        `Untouched Cold/Lightning lost 40,820 or gained tier pen after ${stage}: cold=${snap.coldRow} light=${snap.lightRow}`);
      assert(snap.telemetry.includes('格挡 0%') && snap.telemetry.includes('无法格挡') && snap.telemetry.includes('无法躲避') && snap.telemetry.includes('无法压制'),
        `Maven restrictions or 0% block lost after ${stage}: ${snap.telemetry}`);
    };
    await verifyMavenEdited('Calcs Fire Pen edit');
    await checkOverflow('poe1 calcs desktop maven fire pen override zh-CN');

    // Generate share code via Import/Export tab and reimport to confirm exported PoB code preserves Desktop skill + single override
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Open Import/Export tab');
    const generateBtn = `Array.from(document.querySelectorAll('button')).find(b => b.getClientRects().length && /生成.*分享码|Generate.*Code/i.test(b.textContent || ''))`;
    if (await cdp.evaluate(`Boolean(${generateBtn})`)) {
      await cdpClick(cdp, viewport, generateBtn, 'Generate PoB share code');
    }
    const exportedCode = await waitForBrowser(
      cdp,
      `Array.from(document.querySelectorAll('textarea, input[readonly]')).map(el => el.value?.trim() || '').find(v => v.length > 100 && /^eJ/.test(v)) || null`,
      'Exported PoB code populated',
    );
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await waitForBrowser(cdp, `location.href === 'about:blank'`, 'Unload before reimporting edited Desktop Maven');
    await cdp.send('Storage.clearDataForOrigin', { origin: BASE_URL, storageTypes: 'local_storage' });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?lang=zh-CN#pob=${exportedCode}` });
    await waitForBrowser(
      cdp,
      `Boolean(${state} && ${state}.build?.game === 'poe1' && !${state}.dataLoading && ${state}.calcReady)`,
      'Reimported Desktop Maven build ready',
    );
    await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, navButton('计算明细'), 'Open Calcs after reimport');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-boss-preset-select"]'))`, 'Calcs ready after reimport');
    await verifyMavenEdited('PoB code reimport');

    // 3a-stress. R10-P2-1: +100% Phys as Extra Ele stress toggle on imported Desktop Maven Memory Game
    // lowers EHP with 51,025 waterfall, and reselecting native `uber_maven_memory_game` preserves both waterfall and EHP.
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Maven Memory Game"/>',
      'Desktop Uber Maven Memory Game for +100% Phys as Extra Ele stress parity',
    );
    const mavenStressOffEhp = await cdp.evaluate(`${state}?.calc?.effectiveHitPool ?? 0`);
    const physExtraBtn = `Array.from(document.querySelectorAll('[data-testid="calcs-stress-toggles"] button')).find(b => (b.textContent || '').includes('+100%'))`;
    await cdpClick(cdp, viewport, physExtraBtn, 'Enable +100% Phys as Extra Ele stress toggle on imported Maven');
    await waitForBrowser(
      cdp,
      `Boolean((${physExtraBtn})?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText.includes('51,025'))`,
      'Imported Maven +100% Phys as Extra Ele waterfall 51,025 settled',
    );
    await settledCalcSnapshot(cdp);
    const importedStressed = await cdp.evaluate(`({
      pressed: (${physExtraBtn})?.getAttribute('aria-pressed'),
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(
      importedStressed.pressed === 'true' &&
        importedStressed.waterfall.includes('51,025') &&
        Number.isFinite(importedStressed.ehp) &&
        importedStressed.ehp > 0 &&
        importedStressed.ehp < mavenStressOffEhp,
      `Expected stressed imported Maven EHP < ${mavenStressOffEhp} with 51,025 waterfall, got ${JSON.stringify(importedStressed)}`,
    );
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'uber_maven_memory_game');
    await settledCalcSnapshot(cdp);
    const nativeStressed = await cdp.evaluate(`({
      preset: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      pressed: (${physExtraBtn})?.getAttribute('aria-pressed'),
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(
      nativeStressed.preset === 'uber_maven_memory_game' &&
        nativeStressed.pressed === 'true' &&
        nativeStressed.waterfall.includes('51,025') &&
        nativeStressed.fireRow === importedStressed.fireRow &&
        nativeStressed.ehp === importedStressed.ehp,
      `Reselecting native uber_maven_memory_game under +100% Phys as Extra Ele drifted from imported (${JSON.stringify(importedStressed)} vs ${JSON.stringify(nativeStressed)})`,
    );

    // 3a-roll. R11-P2-1: Imported Desktop Uber Sirus Meteor at Min roll + +100% Phys as Extra Ele
    // matches native `uber_sirus_meteor` across incoming rows (49,249 Fire), final Fire taken, and EHP.
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Sirus Meteor"/>',
      'Desktop Uber Sirus Meteor for Min roll + stress parity',
    );
    const minRollBtn = `document.querySelectorAll('[data-testid="calcs-roll-mode"] button')[0]`;
    await cdpClick(cdp, viewport, minRollBtn, 'Select Min damage roll on imported Desktop Sirus Meteor');
    await waitForBrowser(
      cdp,
      `Boolean((${minRollBtn})?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText.includes('36,937'))`,
      'Imported Desktop Sirus Meteor Min roll 36,937 Fire settled',
    );
    await cdpClick(cdp, viewport, physExtraBtn, 'Enable +100% Phys as Extra Ele on Min Desktop Sirus Meteor');
    await waitForBrowser(
      cdp,
      `Boolean((${physExtraBtn})?.getAttribute('aria-pressed') === 'true' && document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText.includes('49,249'))`,
      'Imported Desktop Sirus Meteor Min + stress 49,249 Fire settled',
    );
    await settledCalcSnapshot(cdp);
    const meteorImportedMin = await cdp.evaluate(`({
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      rollPressed: (${minRollBtn})?.getAttribute('aria-pressed'),
      stressPressed: (${physExtraBtn})?.getAttribute('aria-pressed'),
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    // R12-P2-1: Blank -> 0 -> Blank in Cold Damage leaves untouched Min Physical endpoint (36,937 pre-stress / 49,249 stressed) intact
    if (!(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="calcs-custom-hit-cold"]'))`))) {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="calcs-custom-hit-toggle"]')`, 'Expand Custom Hit drawer on Min Sirus Meteor');
      await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="calcs-custom-hit-cold"]'))`, 'Cold hit input visible');
    }
    await setNumberInput('[data-testid="calcs-custom-hit-cold"]', '0');
    await settledCalcSnapshot(cdp);
    const meteorZeroCold = await cdp.evaluate(`({
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(
      meteorZeroCold.presetLabel.includes('36,937') &&
        meteorZeroCold.fireRow === meteorImportedMin.fireRow &&
        meteorZeroCold.ehp === meteorImportedMin.ehp,
      `Setting Cold Damage to 0 altered untouched Min Sirus Meteor endpoint (${JSON.stringify(meteorImportedMin)} vs ${JSON.stringify(meteorZeroCold)})`,
    );
    await setNumberInput('[data-testid="calcs-custom-hit-cold"]', '');
    await settledCalcSnapshot(cdp);
    await setSelect('[data-testid="calcs-boss-preset-select"]', 'uber_sirus_meteor');
    await settledCalcSnapshot(cdp);
    const meteorNativeMin = await cdp.evaluate(`({
      preset: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      rollPressed: (${minRollBtn})?.getAttribute('aria-pressed'),
      stressPressed: (${physExtraBtn})?.getAttribute('aria-pressed'),
      waterfall: document.querySelector('[data-testid="calcs-mitigation-waterfall"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(
      meteorNativeMin.preset === 'uber_sirus_meteor' &&
        meteorNativeMin.rollPressed === 'true' &&
        meteorNativeMin.stressPressed === 'true' &&
        meteorNativeMin.fireRow.includes('49,249') &&
        meteorNativeMin.fireRow === meteorImportedMin.fireRow &&
        meteorNativeMin.waterfall === meteorImportedMin.waterfall &&
        meteorNativeMin.ehp === meteorImportedMin.ehp,
      `Reselecting native uber_sirus_meteor at Min + stress drifted from imported (${JSON.stringify(meteorImportedMin)} vs ${JSON.stringify(meteorNativeMin)})`,
    );

    // 3a-desktop-return. R13-P2-1: Native WebPoB export edited & saved by Desktop PoB 1 (retaining `bossSkillPreset`
    // while omitting default `Physical` and saving `enemyColdDamage=40000`) drops the stale native tag and sums 40,820 + 40,000 = 80,820 Cold.
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Maven Memory Game"/>\n    <Input name="bossSkillPreset" string="uber_maven_memory_game"/>\n    <Input name="enemyColdDamage" number="40000"/>',
      'Desktop-saved Uber Maven Memory Game with retained native tag and Cold=40000 override',
    );
    const returnedDesktopSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      rawBossPreset: ${state}?.build?.config?.rawInputs?.bossSkillPreset ?? null,
    })`);
    assert(
      returnedDesktopSnap.presetVal === 'desktop:Maven Memory Game' &&
        returnedDesktopSnap.rawBossPreset === null &&
        returnedDesktopSnap.coldRow.includes('80,820') &&
        returnedDesktopSnap.fireRow.includes('40,820'),
      `Expected Desktop-saved Cold=40000 override to drop stale bossSkillPreset and produce 80,820 Cold, got ${JSON.stringify(returnedDesktopSnap)}`,
    );

    // 3a-desktop-cleared. R14-P2-1: Native WebPoB export whose Boss Skill Preset was cleared to None in Desktop PoB 1
    // (`presetBossSkills` and `enemyDamageType` omitted by SaveDB while `<Placeholder>` and `bossSkillPreset` remain)
    // drops the stale WebPoB tag, restores Custom Hit + 8% Uber elemental penetration, and matches the single-line control.
    const clearedInputsCommon =
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="enemyPhysicalDamage" number="30615"/>\n    <Input name="enemyFireDamage" number="0"/>\n    <Input name="enemyColdDamage" number="0"/>\n    <Input name="enemyLightningDamage" number="0"/>\n    <Input name="enemyChaosDamage" number="0"/>\n    <Placeholder name="enemyPhysicalDamage" number="3044"/>\n    <Placeholder name="enemyDamageRollRange" number="70"/>';
    await loadDesktopBuild(
      `    <Input name="bossSkillPreset" string="uber_maven_memory_game"/>\n${clearedInputsCommon}`,
      'Desktop-saved cleared Uber Maven Memory Game (Boss Skill Preset -> None)',
    );
    const clearedDesktopSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      physRow: document.querySelector('[data-testid="calcs-mitigation-row-physical"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      rawBossPreset: ${state}?.build?.config?.rawInputs?.bossSkillPreset ?? null,
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
      maxEle: ${state}?.calc?.maxEleHitTaken ?? 0,
    })`);
    await loadDesktopBuild(
      clearedInputsCommon,
      'Single-line control for cleared Uber Maven Memory Game (no bossSkillPreset tag)',
    );
    const clearedControlSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      physRow: document.querySelector('[data-testid="calcs-mitigation-row-physical"]')?.innerText || '',
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
      maxEle: ${state}?.calc?.maxEleHitTaken ?? 0,
    })`);
    assert(
      clearedDesktopSnap.presetVal === 'custom' &&
        clearedDesktopSnap.rawBossPreset === null &&
        clearedDesktopSnap.physRow.includes('30,615') &&
        clearedDesktopSnap.fireRow.includes('穿透 8%') &&
        clearedDesktopSnap.ehp > 0 &&
        clearedDesktopSnap.presetVal === clearedControlSnap.presetVal &&
        clearedDesktopSnap.physRow === clearedControlSnap.physRow &&
        clearedDesktopSnap.fireRow === clearedControlSnap.fireRow &&
        clearedDesktopSnap.ehp === clearedControlSnap.ehp &&
        clearedDesktopSnap.maxEle === clearedControlSnap.maxEle,
      `Expected cleared Desktop save to drop stale bossSkillPreset and match single-line control, got tagged=${JSON.stringify(clearedDesktopSnap)} vs ctrl=${JSON.stringify(clearedControlSnap)}`,
    );

    // 3a-atziri-tier-edit. R15-P2-1: Native `uber_atziri_flameblast` edited from Uber to Pinnacle in Desktop PoB 1
    // (`enemyIsBoss` omitted by SaveDB as default `"Pinnacle"`) drops the stale native Uber tag, preserves Pinnacle
    // enemy tier in Configuration/offence (no -70% Uber DPS cut), and matches the single-line control.
    const atziriPinnacleCommon =
      '    <Input name="presetBossSkills" string="Atziri Flameblast"/>\n    <Input name="enemyLevel" number="83"/>\n    <Input name="enemyDamageType" string="Spell"/>\n    <Input name="enemyPhysicalDamage" number="0"/>\n    <Input name="enemyFireDamage" number="24430"/>\n    <Input name="enemyColdDamage" number="0"/>\n    <Input name="enemyLightningDamage" number="0"/>\n    <Input name="enemyChaosDamage" number="0"/>\n    <Input name="enemyFirePen" number="10"/>\n    <Placeholder name="enemyFireDamage" number="73722"/>\n    <Placeholder name="enemyDamageRollRange" number="70"/>';
    await loadDesktopBuild(
      `    <Input name="bossSkillPreset" string="uber_atziri_flameblast"/>\n${atziriPinnacleCommon}`,
      'Desktop-saved Uber Atziri edited from Uber to Pinnacle',
    );
    const atziriPinnacleCalcsSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      totalDps: ${state}?.calc?.totalDps ?? 0,
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    await cdpClick(cdp, viewport, navButton('配置'), 'Open Configuration to inspect Uber Atziri Pinnacle tier');
    const atziriConfigTier = await waitForBrowser(
      cdp,
      `document.querySelector('[data-testid="config-enemy-type"]')?.value || null`,
      'Config Enemy Type select visible for Atziri Pinnacle save',
    );
    await loadDesktopBuild(
      atziriPinnacleCommon,
      'Single-line control for Uber Atziri edited to Pinnacle',
    );
    const atziriPinnacleCtrlSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      fireRow: document.querySelector('[data-testid="calcs-mitigation-row-fire"]')?.innerText || '',
      totalDps: ${state}?.calc?.totalDps ?? 0,
      ehp: ${state}?.calc?.effectiveHitPool ?? 0,
    })`);
    assert(
      atziriPinnacleCalcsSnap.presetVal === 'desktop:Atziri Flameblast' &&
        atziriConfigTier === 'Pinnacle' &&
        atziriPinnacleCalcsSnap.fireRow.includes('39,088') &&
        atziriPinnacleCalcsSnap.totalDps > 0 &&
        atziriPinnacleCalcsSnap.totalDps === atziriPinnacleCtrlSnap.totalDps &&
        atziriPinnacleCalcsSnap.ehp === atziriPinnacleCtrlSnap.ehp,
      `Expected Uber Atziri Pinnacle Desktop save to preserve Pinnacle tier and match control DPS/EHP, got tier=${atziriConfigTier} tagged=${JSON.stringify(atziriPinnacleCalcsSnap)} vs ctrl=${JSON.stringify(atziriPinnacleCtrlSnap)}`,
    );

    // 3b. Imported Desktop Uber Shaper Ball -> verify evaluated 13,584 Cold & SpellProjectile -> edit Cold Pen = 15 in ConfigTab -> clear override & switch Enemy Type to None -> verify full Desktop preset cleanup
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Shaper Ball"/>',
      'Desktop Uber Shaper Ball',
    );
    const shaperDesktop = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
      coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
    })`);
    assert(shaperDesktop.presetVal === 'desktop:Shaper Ball' && shaperDesktop.presetLabel.includes('13,584') && !shaperDesktop.presetLabel.includes('14,766'),
      `Expected evaluated 13,584 Cold on Desktop Uber Shaper Ball label, got ${JSON.stringify(shaperDesktop)}`);
    assert(shaperDesktop.categoryVal === 'SpellProjectile' && shaperDesktop.coldRow.includes('13,584') && shaperDesktop.coldRow.includes('穿透 40%'),
      `Expected SpellProjectile & 13,584 Cold / 40% pen in waterfall, got ${JSON.stringify(shaperDesktop)}`);

    await cdpClick(cdp, viewport, navButton('配置'), 'Open Configuration for Desktop Shaper Ball edit');
    await waitForBrowser(cdp, `Boolean(document.querySelector('[data-testid="config-enemy-pen-cold"]'))`, 'Config Cold Pen input visible');
    await setNumberInput('[data-testid="config-enemy-pen-cold"]', '15');
    await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, navButton('计算明细'), 'Return to Calcs after Config Cold Pen edit');
    await waitForBrowser(
      cdp,
      `document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText.includes('穿透 15%')`,
      'Config Cold Pen = 15 reflected in Calcs',
    );
    const shaperConfigEdited = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
      coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
    })`);
    assert(shaperConfigEdited.presetVal === 'desktop:Shaper Ball' && shaperConfigEdited.categoryVal === 'SpellProjectile' && shaperConfigEdited.coldRow.includes('13,584'),
      `Config Cold Pen edit discarded Desktop Shaper Ball 13,584 hit: ${JSON.stringify(shaperConfigEdited)}`);

    await cdpClick(cdp, viewport, navButton('配置'), 'Open Configuration to clear Cold Pen & change Enemy Type to Guardian then None');
    await setNumberInput('[data-testid="config-enemy-pen-cold"]', '');
    await setSelect('[data-testid="config-enemy-type"]', 'Guardian');
    await waitForBrowser(cdp, `document.querySelector('[data-testid="config-enemy-type"]')?.value === 'Guardian'`, 'Enemy Type set to Guardian');
    await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, navButton('导入 / 导出'), 'Open Import/Export after switching to Guardian');
    if (await cdp.evaluate(`Boolean(${generateBtn})`)) {
      await cdpClick(cdp, viewport, generateBtn, 'Generate Guardian PoB share code');
    }
    const guardianExportedCode = await waitForBrowser(
      cdp,
      `Array.from(document.querySelectorAll('textarea, input[readonly]')).map(el => el.value?.trim() || '').find(v => v.length > 100 && /^eJ/.test(v)) || null`,
      'Exported Guardian PoB code populated',
    );
    const guardianXml = inflateSync(Buffer.from(guardianExportedCode, 'base64url')).toString('utf8');
    assert(guardianXml.includes('<Input name="enemyIsBoss" string="Boss"') && !guardianXml.includes('string="Guardian"'),
      `Expected Guardian tier change to export Desktop-compatible string="Boss", got: ${guardianXml}`);

    await cdpClick(cdp, viewport, navButton('配置'), 'Return to Configuration to set Enemy Type to None');
    await setSelect('[data-testid="config-enemy-type"]', 'None');
    await waitForBrowser(cdp, `document.querySelector('[data-testid="config-enemy-type"]')?.value === 'None'`, 'Enemy Type set to None');
    await settledCalcSnapshot(cdp);
    await cdpClick(cdp, viewport, navButton('计算明细'), 'Return to Calcs after Enemy Type None on Desktop Shaper Ball');
    const shaperDesktopCleared = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
      coldRow: document.querySelector('[data-testid="calcs-mitigation-row-cold"]')?.innerText || '',
      hasPenEq: Boolean(document.querySelector('[data-testid="calcs-penetration-equation"]')),
    })`);
    assert(shaperDesktopCleared.presetVal === 'default' && shaperDesktopCleared.categoryVal === 'Average' && !shaperDesktopCleared.coldRow.includes('穿透') && !shaperDesktopCleared.hasPenEq,
      `Enemy Type None failed to clear imported Desktop Shaper Ball: ${JSON.stringify(shaperDesktopCleared)}`);

    // 3c. Imported Desktop DoT preset (`Shaper Beam`) -> identifiable localized option, `DamageOverTime` category, DoT notice, and NO synthetic 9,999 hit survival telemetry
    await loadDesktopBuild(
      '    <Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Shaper Beam"/>',
      'Desktop Shaper Beam DoT',
    );
    const beamSnap = await cdp.evaluate(`({
      presetVal: document.querySelector('[data-testid="calcs-boss-preset-select"]')?.value,
      presetLabel: document.querySelector('[data-testid="calcs-boss-preset-select"] option:checked')?.textContent?.trim() || '',
      categoryVal: document.querySelector('[data-testid="calcs-hit-category-select"]')?.value,
      hasDotNotice: Boolean(document.querySelector('[data-testid="calcs-dot-preset-notice"]')),
      hasHitTelemetry: Boolean(document.querySelector('[data-testid="calcs-ehp-telemetry"]')),
      panelText: document.querySelector('[data-testid="calcs-hit-simulator"]')?.parentElement?.innerText || '',
    })`);
    assert(beamSnap.presetVal === 'desktop:Shaper Beam' && beamSnap.presetLabel.includes('塑界者光束') && beamSnap.presetLabel.includes('持续伤害') && beamSnap.categoryVal === 'DamageOverTime' && beamSnap.hasDotNotice,
      `Expected localized DoT state for Shaper Beam, got ${JSON.stringify(beamSnap)}`);
    assert(!beamSnap.hasHitTelemetry && !beamSnap.panelText.includes('9,999'),
      `DoT preset rendered synthetic hit survival telemetry: ${JSON.stringify(beamSnap)}`);
    await checkOverflow('poe1 calcs desktop shaper beam dot zh-CN');

    return { preset: presetCheck.preset, shaperSrc: shaperPen.src, beam: beamSnap.presetVal };
  });
}

function gamesForFilter(gameFilter) {
  return gameFilter === 'all' ? ['poe1', 'poe2'] : [gameFilter];
}

function getFunctionalDefinitions(builds = [], gameFilter = 'all') {
  const parityIds = { poe1: 'poe1-hierophant-spark-nova', poe2: 'poe2-stormweaver-spark' };
  const parityBuilds = () => gamesForFilter(gameFilter).map(game => {
    const id = parityIds[game];
    const entry = builds.find(entry => entry.id === id);
    if (!entry) throw new Error(`Missing rich trilingual parity fixture: ${id}`);
    return entry;
  });
  const definitions = [
    ['poe1', 'fn-poe1-nested-cluster-walkthrough', 'PoE 1 3-tier nested cluster 5-step walkthrough (Canvas + ItemsTab + Edit + Export)',
      (port, viewport) => verifyPoe1NestedClusterWalkthrough(port, viewport)],
    ['poe1', 'fn-poe1-bloodline-ascendancy', 'PoE 1 Bloodline Secondary Ascendancy selector, canvas panel & focus button',
      (port, viewport) => verifyPoe1BloodlineAscendancy(port, viewport)],
    ['both', 'fn-config-filter-and-endgame-jewels', 'ConfigTab Relevant-Only smart filter & PoE 1 Watcher/Forbidden builder',
      (port, viewport) => verifyConfigFilterAndEndgameJewels(port, viewport, builds, gameFilter)],
    ['poe2', 'fn-exp-tree-compare', 'Default-off lazy tree experiment, real comparison and Labs escape hatch',
      (port, viewport) => verifyExperimentalTreeCompare(port, viewport, builds)],
    ['both', 'fn-trade-weighted-sum', 'Both games, three locales, Worker weights and real clipboard',
      (port, viewport) => verifyTradeWeightedSum(port, viewport, builds, gameFilter)],
    ['poe2', 'fn-jewel-radius-poe2-workshop', 'PoE 2 jewel workshop, Split Personality alternate starts and cascade pruning in three locales',
      (port, viewport) => verifyPoe2JewelWorkshop(port, viewport, builds)],
    ['both', 'fn-anoint-and-tattoo', 'Dual-game anoint recipes, worker ranking, tattoo and Undo',
      (port, viewport) => verifyAnointAndTattoo(port, viewport, builds, gameFilter)],
    ['poe2', 'fn-poe-ninja-char-url-reject', 'Reject character URLs without game fallback', verifyCharacterUrlRejection],
    ['poe1', 'fn-item-paste-stat-effect-zh', 'CN item paste changes live calculation', verifySimplifiedItemPaste],
    ['poe1', 'fn-item-paste-stat-effect-zh-tw', 'TW item paste changes live calculation', verifyTraditionalItemPaste],
    ['both', 'fn-trilingual-ui-and-calc-parity', 'Both games, three locales, seven tabs, 95% rendered affix localization',
      (port, viewport) => verifyTrilingualParity(port, viewport, parityBuilds())],
    ['poe1', 'fn-edge-win-canvas-clipboard', 'HiDPI 1.25x Desktop Canvas Wheel Zoom + Real Clipboard + CN Guidance', verifyDesktopClipboard, true],
    ['poe2', 'fn-passive-tree-dealloc-undo', 'Foreign-start Gemling real canvas deallocation and Undo', verifyForeignTree],
    ['both', 'fn-poe1-timeless-jewel-finder', 'Timeless seed search and live LUT equip impact',
      (port, viewport) => verifyTimelessFinder(port, viewport, builds, gameFilter)],
    ['poe1', 'fn-poe1-timeless-trade-e2e', 'PoE 1 Legion / Timeless Jewel official Trade E2E (Tencent CN & Intl, single & batch, Devotion, 4600-char packing, EN/ZH-CN/ZH-TW)',
      (port, viewport) => verifyTimelessTradeE2E(port, viewport, builds)],
    ['both', 'fn-items-runes-abyss-workbench', 'PoE 2 Rune Editor + Abyssal Sub-Sockets + Prefix/Suffix Rare Workbench',
      (port, viewport) => verifyItemsRunesAbyssWorkbench(port, viewport, gameFilter)],
    ['both', 'fn-skills-dps-sort-and-spectre', 'Dual-game support DPS sort/replace & trilingual Spectre/Companion selector',
      (port, viewport) => verifySkillsDpsSortAndSpectre(port, viewport, gameFilter)],
    ['both', 'fn-rare-trade-and-timeless-tooltip', 'Dual-game (PoE 1/2, zh-CN/zh-TW) rare affix Trade modal & real pointer Timeless/Tattoo tooltips',
      (port, viewport) => verifyRareTradeAndTimelessTooltip(port, viewport, builds, gameFilter)],
    ['both', 'fn-native-feedback-modal', 'Native Feedback Modal (zh-CN/zh-TW, Desktop/Mobile 0 overflow, sanitization & mocked POST submit)',
      (port, viewport) => verifyNativeFeedbackModal(port, viewport, gameFilter)],
    ['both', 'fn-update-notification', 'Top-Right Update Indicator & Changelog Modal (no auto-reload/popup, zh-CN/zh-TW, Desktop/Mobile 0 overflow)',
      (port, viewport) => verifyUpdateNotification(port, viewport, gameFilter)],
    ['both', 'fn-quality-badges-and-self-chill', 'SkillsTab Per-Active-Gem Quality Badges (F8) + Calcs Q% + ConfigTab Self-Chill Live DPS/RWD (Desktop/Mobile 0 overflow)',
      (port, viewport) => verifyQualityBadgesAndSelfChill(port, viewport, gameFilter)],
    ['both', 'fn-topbar-search-rwd-polish', 'TopBar Class Dropdown & Tree Search Anti-Clipping + Zero Overflow (1280x800 / 1440x860 / 390x844, EN/ZH-CN/ZH-TW)',
      (port, viewport) => verifyTopbarAndSearchPolish(port, viewport, gameFilter)],
    ['both', 'fn-items-grouping-and-structured-workbench', 'Issue #6 Equipment Slot Grouping + Side-by-Side Workspace + Structured Affix Pools & Tier Quick-Picker (PoE 2 zh-TW & PoE 1 zh-CN, 1280/1440/390)',
      (port, viewport) => verifyItemsGroupingAndStructuredWorkbench(port, viewport, gameFilter)],
    ['both', 'fn-issue9-offence-projectiles-gloves', 'Issue #9 Offence Breakdowns, Sheet vs Effective Crit, Projectiles + Secondary, 8L Gloves Pseudo-Links & Enemy Evasion Preset Sync (PoE 1 & PoE 2, zh-CN/zh-TW/en, 1440/1280/390)',
      (port, viewport) => verifyOffenceBreakdownProjectilesAndGloves(port, viewport, gameFilter)],
    ['poe1', 'fn-issue10-spectre-buffs-and-damage-sources', 'Issues #10/#11 PoE 1 Multi-Spectre & Animate Guardian Buff Toggles + Localized Damage Source Listing (zh-CN, 1440/1280/390)',
      (port, viewport) => verifyIssue10SpectreBuffsAndDamageSources(port, viewport)],
    ['both', 'fn-issue13-poe2-char-import-guidance', 'Issue #13 PoE 2 OAuth and WeGame guidance, PoE 1 fetch and direct JSON (zh-CN/zh-TW)',
      (port, viewport) => verifyIssue13CharacterImportGuidance(port, viewport, gameFilter)],
    ['both', 'fn-issue15-equipment-paperdoll-icons', 'Issue #15 poe.ninja-style Equipment Paperdoll & Item Artwork (PoE 2 & PoE 1, zh-TW/zh-CN/en, Unique vs Base vs Fallback, Desktop/Mobile 0 overflow)',
      (port, viewport) => verifyIssue15EquipmentPaperdollIcons(port, viewport, builds, gameFilter)],
    ...poe2V1Definitions({ functionalViewport, cdpClick, waitForBrowser, inspectFunctionalTab,
      navButton, visible, setMobileMenu, withClipboardLock, baseUrl: BASE_URL }),
    ['both', 'fn-issue21-tree-canvas-layout', 'Issue #21 Option A Passive Tree Canvas Space, Single-Row Bar, Tools Popover, Camera Controls, Sidebar Collapse & Focus Mode (Desktop 1440x860 / 1280x720 & Mobile 390x844)',
      (port, viewport) => verifyIssue21TreeCanvasLayout(port, viewport, gameFilter)],
    ['poe2', 'fn-poe2-weapon-set-3', 'PoE 2 Manifold Master Set III cold import, weapon/passive/skill isolation and lossless share round-trip', verifyPoe2WeaponSet3],
    ['poe2', 'fn-poe2-crafting-simulator', 'PoE 2 1.0 Crafting Simulator: Forgemarks, Reforge, Confidence Badges, 1.0 Guide & MDP Route Planner (Desktop/Mobile 0 overflow)', verifyPoe2CraftingSimulator],
    ['poe2', 'fn-poe2-dirty-import-tree-parity', 'PoE 2 1.0 dirty import recovery: Shadow/Assassin class+ascendancy, multi-choice Override, 1.0 jewel sockets 32671/53779 & tree render (Desktop/Mobile 0 overflow)', verifyPoe2DirtyImportTreeParity],
    ['both', 'fn-dual-game-craft-workbench-audit', 'Dual-game Crafting & Unique Workbenches: PoE 1 Unique/Eldritch/Synth/Flask (zh-TW) & PoE 2 Abyss/Fractured/Desecrated/Double-Corrupt/Simulator (zh-CN) (Desktop/Mobile 0 overflow)',
      (port, viewport) => verifyDualGameCraftWorkbenchAudit(port, viewport, gameFilter)],
    ['both', 'fn-issue67-68-jewel-socket-discovery-and-hydration', 'Issues #67/#68 Jewel Socket Discoverability, 0-Socket Auto-Allocation, Workshop/Timeless Re-Hydration & In-Place Seed Updates (PoE 2 & PoE 1, zh-CN/zh-TW, Desktop/Mobile 0 overflow)',
      (port, viewport) => verifyIssue67And68JewelSocketsAndHydration(port, viewport, gameFilter)],
    ['poe1', 'fn-issue69-70-71-eternal-damnation-and-penetration-ui', 'Issues #69/#70/#71 PoE 1 Eternal Damnation DR & localization, 0%-pen Boss Presets & Calcs penetration provenance (zh-CN/zh-TW, Desktop/Mobile 0 overflow)', verifyIssue69To71EternalDamnationAndPenetration],
    ['poe2', 'fn-poe2-timeless-jewel-finder', 'PoE 2 1.0 Timeless Jewel live seed finder, Trade2 direct search & live equip',
      (port, viewport) => verifyPoe2TimelessJewelFinder(port, viewport, builds)],
  ];
  return definitions.map(([game, id, title, verify, desktopOnly]) => ({
    game, id, title, verify, desktopOnly,
    className: game === 'poe2' && id === 'fn-passive-tree-dealloc-undo' ? 'Mercenary' : 'Functional',
    ascendancyName: id === 'fn-passive-tree-dealloc-undo' ? 'Gemling Legionnaire' : 'IndependentInput',
  }));
}

function padRight(str, width) {
  const s = String(str);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function printSummaryTable(results) {
  const headers = ['Game', 'Build ID', 'Class / Ascendancy', 'Desktop', 'Mobile', 'Status'];
  const rows = results.map((r) => [
    r.game.toUpperCase(),
    r.id,
    r.ascendancyName && r.ascendancyName !== 'None'
      ? `${r.className}/${r.ascendancyName}`
      : r.className,
    r.desktop.passed ? 'PASS' : `FAIL (${r.desktop.issues.length})`,
    r.mobile.desktopOnly ? 'DESKTOP_ONLY / SKIP' : r.mobile.passed ? 'PASS' : `FAIL (${r.mobile.issues.length})`,
    r.desktop.passed && r.mobile.passed ? 'PASS' : 'FAIL',
  ]);

  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((row) => String(row[i]).length)),
  );
  const sep = widths.map((w) => '-'.repeat(w + 2)).join('+');
  const formatRow = (row) => row.map((cell, i) => ` ${padRight(cell, widths[i])} `).join('|');

  console.log('\n' + sep);
  console.log(formatRow(headers));
  console.log(sep);
  for (const row of rows) {
    console.log(formatRow(row));
  }
  console.log(sep);

  const failed = results.filter((r) => !r.desktop.passed || !r.mobile.passed);
  const passed = results.length - failed.length;
  const mobileSkipped = results.filter(r => r.mobile.skipped).length;
  console.log(
    `\nE2E Summary: ${passed}/${results.length} checks passed across Desktop (1440x860) & Mobile (390x844); mobile: ${results.length - mobileSkipped} executed, ${mobileSkipped} DESKTOP_ONLY / SKIP.`,
  );

  if (failed.length > 0) {
    console.log('\nFailure Details:');
    for (const r of failed) {
      console.log(`\n- [${r.game}] ${r.id} (${r.title})`);
      for (const issue of r.desktop.issues) {
        console.log(`    [desktop] ${issue}`);
      }
      for (const issue of r.mobile.issues) {
        console.log(`    [mobile]  ${issue}`);
      }
    }
  }
}

export function parseGameFilterArg(argv) {
  let value;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--game') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --game. Expected all|poe1|poe2.');
      }
      value = next;
      i++;
    } else if (arg.startsWith('--game=')) {
      value = arg.slice('--game='.length);
    }
  }
  const resolved = value === undefined ? 'all' : value;
  if (resolved !== 'all' && resolved !== 'poe1' && resolved !== 'poe2') {
    throw new Error(`Invalid --game "${resolved}". Expected all|poe1|poe2.`);
  }
  return resolved;
}

// Single-Chrome multi-context tabs share one browser process (~120-180 MB per active context
// with periodic browser rotation), allowing 4 concurrent contexts safely on 16 GiB hosts.
const BYTES_PER_CHROME_WORKER_BUDGET = 4 * 1024 ** 3;
const DEFAULT_MAX_TASKS_PER_BROWSER = 45;

export const SMOKE_BUILD_IDS = {
  poe1: [
    'poe1-elementalist-chaos-golem',
    'poe1-hierophant-spark-nova',
    'poe1-slayer-elemental-hit',
    'cn-poe1-pobbin-juggernaut-glacial-hammer',
  ],
  poe2: [
    'poe2-stormweaver-spark',
    'poe2-1_0-master-at-arms',
    'poe2-1_0-infernalist-minions',
    'poe2-1_0-infiltrator-traps',
    'cn-poe2-wegame-spirit-walker',
  ],
};

export const SMOKE_FN_IDS = {
  poe1: [
    'fn-trilingual-ui-and-calc-parity',
    'fn-poe1-timeless-jewel-finder',
    'fn-poe1-timeless-trade-e2e',
    'fn-config-filter-and-endgame-jewels',
    'fn-rare-trade-and-timeless-tooltip',
    'fn-update-notification',
  ],
  poe2: [
    'fn-trilingual-ui-and-calc-parity',
    'fn-jewel-radius-poe2-workshop',
    'fn-poe2-timeless-jewel-finder',
    'fn-poe2-crafting-simulator',
    'fn-poe2-weapon-set-3',
    'fn-rare-trade-and-timeless-tooltip',
    'fn-issue67-68-jewel-socket-discovery-and-hydration',
    'fn-update-notification',
  ],
};

export function parseE2eCliOptions(
  argv,
  env = process.env,
  cpuCount = os.availableParallelism?.() ?? os.cpus().length,
  totalMemBytes = os.totalmem(),
) {
  const gameFilter = parseGameFilterArg(argv);
  let tier = 'full';
  let only = [];
  let include = [];
  let buildsOnly = false;
  let fnOnly = false;
  let concurrencyValue = env.E2E_CONCURRENCY;
  let jsonOutPath = env.JSON_OUT || '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const name = arg.split('=')[0];
    if (name === '--builds-only') buildsOnly = true;
    else if (name === '--fn-only') fnOnly = true;
    else if (['--only', '--include', '--tier', '--concurrency', '--json-out'].includes(name)) {
      let value;
      if (arg.includes('=')) value = arg.slice(name.length + 1);
      else {
        value = argv[i + 1];
        if (value && !value.startsWith('--')) i++;
        else value = '';
      }
      if (name === '--tier') {
        if (!value) throw new Error('Missing value for --tier. Expected full|smoke.');
        if (value !== 'full' && value !== 'smoke') throw new Error(`Invalid --tier "${value}". Expected full|smoke.`);
        tier = value;
      } else if (name === '--only' || name === '--include') {
        if (!value) throw new Error(`${name} requires a functional check ID`);
        // Keep the original combined check ID for scheduling and existing callers.
        const ids = [...new Set(value.split(',').map(id => id.trim())
          .map(id => id === 'fn-timeless-jewel-tooltips' ? 'fn-rare-trade-and-timeless-tooltip' : id))];
        if (ids.includes('')) throw new Error(`${name} requires non-empty check IDs`);
        if (name === '--only') only = ids;
        else include = [...new Set([...include, ...ids])];
      } else {
        if (!value) throw new Error(`Missing value for ${name}`);
        if (name === '--concurrency') concurrencyValue = value;
        else jsonOutPath = value;
      }
    }
  }
  if (buildsOnly && fnOnly) throw new Error('--builds-only and --fn-only are mutually exclusive');
  if (tier === 'smoke' && only.length) throw new Error('Conflicting flags: --tier smoke cannot be combined with --only');
  if (tier !== 'smoke' && include.length) throw new Error('--include can only be used with --tier smoke');
  const cpuBudget = Math.min(5, Math.max(1, Math.floor(cpuCount / 2)));
  const memBudget =
    Number.isFinite(totalMemBytes) && totalMemBytes > 0
      ? Math.max(1, Math.floor(totalMemBytes / BYTES_PER_CHROME_WORKER_BUDGET))
      : 5;
  const concurrency = concurrencyValue === undefined
    ? Math.min(cpuBudget, memBudget) : Number(concurrencyValue);
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error('Invalid concurrency. Expected a positive integer for --concurrency or E2E_CONCURRENCY.');
  }
  const catalog = [
    ...poe1Fixtures.builds.map(entry => ({ id: entry.id, game: 'poe1' })),
    ...poe2Fixtures.builds.map(entry => ({ id: entry.id, game: 'poe2' })),
    ...poe2V1Fixtures.builds.map(entry => ({ id: entry.id, game: 'poe2' })),
    ...(env.SKIP_LIVE_CN_E2E === '1' ? [] : cnFixtures.builds),
    ...getFunctionalDefinitions(),
  ];
  const selectionFlag = tier === 'smoke' ? '--include' : '--only';
  for (const id of tier === 'smoke' ? include : only) {
    const match = catalog.find(entry => entry.id === id);
    if (!match) throw new Error((id.startsWith('fn-') ? 'Unknown functional check: ' : 'Unknown build or functional check: ') + id);
    if (gameFilter !== 'all' && match.game !== 'both' && match.game !== gameFilter) {
      throw new Error(`Conflicting flags: ${selectionFlag} ${id} targets "${match.game}", which does not match --game ${gameFilter}`);
    }
    if ((buildsOnly && id.startsWith('fn-')) || (fnOnly && !id.startsWith('fn-'))) {
      throw new Error(`Conflicting flags: ${selectionFlag} ${id} does not match ${buildsOnly ? '--builds-only' : '--fn-only'}`);
    }
  }
  return { gameFilter, tier, only, include, buildsOnly, fnOnly, concurrency, jsonOutPath };
}

export function buildE2eRows(builds, options) {
  const { gameFilter } = options;
  const scopedBuilds = gameFilter === 'all' ? builds : builds.filter(build => build.game === gameFilter);
  const smokeIds = options.tier === 'smoke'
    ? gamesForFilter(gameFilter).flatMap(game => [...SMOKE_BUILD_IDS[game], ...SMOKE_FN_IDS[game]])
    : null;
  const selectedIds = smokeIds ? new Set([...smokeIds, ...options.include]) : new Set(options.only);
  return [
    ...(options.fnOnly ? [] : scopedBuilds.map(entry => ({
      ...entry, verify: (port, viewport) => verifyBuildInViewport(port, entry, viewport),
    }))),
    ...(options.buildsOnly ? [] : getFunctionalDefinitions(scopedBuilds, gameFilter)),
  ].filter(row => (gameFilter === 'all' || row.game === 'both' || row.game === gameFilter)
    && (!selectedIds.size || selectedIds.has(row.id)));
}

async function main() {
  if (typeof WebSocket !== 'function' || typeof fetch !== 'function') {
    throw new Error('Node 22+ with built-in WebSocket and fetch is required.');
  }

  const options = parseE2eCliOptions(process.argv.slice(2));
  const { gameFilter, jsonOutPath } = options;
  const browserSelection = resolveBrowserSelection();
  const chromeBin = browserSelection.binary;
  console.log(`Browser selection: ${browserSelection.label}`);

  const allBuilds = loadFixtures();
  const builds = gameFilter === 'all' ? allBuilds : allBuilds.filter((b) => b.game === gameFilter);
  const rows = buildE2eRows(allBuilds, options);
  const scheduledTasks = buildViewportSchedule(rows);
  const workerCount = Math.min(options.concurrency, Math.max(1, scheduledTasks.length));
  console.log(`Loaded ${builds.length}/${allBuilds.length} poe.ninja builds from ${FIXTURES_DIR} (game=${gameFilter})`);
  console.log(`Target WebPoB server: ${BASE_URL}`);

  // Verify target server is reachable before spawning Chrome
  try {
    const res = await fetch(BASE_URL);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    throw new Error(
      `WebPoB server at ${BASE_URL} is not reachable (${err instanceof Error ? err.message : err}). Start the server or pass BASE_URL=...`,
    );
  }

  defaultBrowserTracker.reset();
  const useStaticCache = process.env.E2E_STATIC_CACHE
    ? process.env.E2E_STATIC_CACHE !== '0'
    : IS_REMOTE_TARGET;
  const staticAssetCache = useStaticCache ? createStaticAssetCache({ baseUrl: BASE_URL }) : null;
  const maxTasksPerBrowser = Math.max(
    8,
    Number.isSafeInteger(Number(process.env.E2E_BROWSER_ROTATE_TASKS)) && Number(process.env.E2E_BROWSER_ROTATE_TASKS) > 0
      ? Number(process.env.E2E_BROWSER_ROTATE_TASKS)
      : DEFAULT_MAX_TASKS_PER_BROWSER,
  );
  const allLaunchedWorkers = new Set();
  let stopping = false;
  let cleanupPromise;

  const browserPool = createBrowserLeasePool({
    maxTasksPerBrowser,
    launchBrowser: async () => {
      let port;
      do {
        port = await getFreePort();
      } while ([...allLaunchedWorkers].some(w => w.port === port));
      if (stopping) throw new Error('Chrome startup interrupted');
      const worker = { port, userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-ninja-e2e-')) };
      allLaunchedWorkers.add(worker);
      try {
        await launchHeadlessChrome(chromeBin, port, worker.userDataDir, proc => { worker.proc = proc; }, workerCount + 2);
        if (staticAssetCache) {
          const browser = await getBrowserClient(port);
          await staticAssetCache.attachToBrowser(browser);
        }
        return worker;
      } catch (error) {
        allLaunchedWorkers.delete(worker);
        await defaultBrowserTracker.retireWorker(worker);
        throw error;
      }
    },
    retireBrowser: async (worker) => {
      allLaunchedWorkers.delete(worker);
      await defaultBrowserTracker.retireWorker(worker);
    },
  });

  const cleanup = () => {
    stopping = true;
    cleanupPromise ??= (async () => {
      await browserPool.closeAll();
      await defaultBrowserTracker.cleanup([...allLaunchedWorkers]);
      allLaunchedWorkers.clear();
    })();
    return cleanupPromise;
  };
  const onSigint = () => { void cleanup().finally(() => process.exit(130)); };
  const onSigterm = () => { void cleanup().finally(() => process.exit(143)); };
  const onSighup = () => { void cleanup().finally(() => process.exit(129)); };
  const onProcessExit = () => {
    for (const worker of allLaunchedWorkers) {
      if (worker.proc && worker.proc.exitCode === null && worker.proc.signalCode === null) {
        try { worker.proc.kill('SIGKILL'); } catch { /* ignore */ }
      }
      if (worker.userDataDir) {
        try { fs.rmSync(worker.userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  };
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  process.once('SIGHUP', onSighup);
  process.once('exit', onProcessExit);

  try {
    console.log(
      `Running ${rows.length} checks / ${scheduledTasks.length} viewport tasks across ${workerCount} concurrent browser contexts (single-Chrome pool, rotate every ${maxTasksPerBrowser} tasks, staticCache=${staticAssetCache ? 'on' : 'off'}, LPT order)`,
    );
    const startedAt = Date.now();
    const results = await runScheduledPool(
      rows,
      workerCount,
      async (task) => {
        const lease = await browserPool.acquire();
        try {
          return await task.row.verify(lease.port, task.viewport);
        } finally {
          await lease.release();
        }
      },
      (task, result, durationMs, done, total) => {
        console.log(`[done ${done}/${total}] [${task.row.game}] ${task.row.id} (${task.viewport.name}) ${result.passed ? 'PASS' : 'FAIL'} in ${(durationMs / 1000).toFixed(1)}s`);
      },
    );

    if (staticAssetCache) {
      const { hits, misses, cachedCount, cachedBytes, bytesSaved } = staticAssetCache.stats;
      console.log(
        `Static asset cache: ${hits} hits / ${misses} network fetches (${cachedCount} assets, ${(cachedBytes / (1024 * 1024)).toFixed(1)} MB resident, saved ${(bytesSaved / (1024 * 1024)).toFixed(1)} MB WAN transfer across ${browserPool.generationsLaunched} browser generation(s))`,
      );
    }

    printSummaryTable(results);
    const passedCount = results.filter((r) => r.desktop.passed && r.mobile.passed).length;
    const anyFailed = passedCount !== results.length;
    if (jsonOutPath) {
      fs.mkdirSync(path.dirname(path.resolve(jsonOutPath)), { recursive: true });
      fs.writeFileSync(
        path.resolve(jsonOutPath),
        JSON.stringify(
          {
            targetUrl: BASE_URL,
            gameFilter,
            ranAt: new Date().toISOString(),
            durationMs: Date.now() - startedAt,
            passedCount,
            totalCount: results.length,
            ok: !anyFailed,
            builds: results.map((r) => ({
              game: r.game,
              id: r.id,
              title: r.title,
              className: r.className,
              ascendancyName: r.ascendancyName,
              durationMs: r.durationMs,
              desktopPassed: r.desktop.passed,
              mobilePassed: r.mobile.skipped ? null : r.mobile.passed,
              mobileStatus: r.mobile.desktopOnly ? 'DESKTOP_ONLY' : r.mobile.skipped ? 'SKIP' : r.mobile.passed ? 'PASS' : 'FAIL',
              mobileSkipped: Boolean(r.mobile.skipped),
              desktopOnly: Boolean(r.mobile.desktopOnly),
              status: r.desktop.passed && r.mobile.passed ? 'PASS' : 'FAIL',
              desktopIssues: r.desktop.issues,
              mobileIssues: r.mobile.issues,
              ...(r.desktop.evidence ? { desktopEvidence: r.desktop.evidence } : {}),
              ...(r.mobile.evidence ? { mobileEvidence: r.mobile.evidence } : {}),
            })),
          },
          null,
          2,
        ),
        'utf8',
      );
    }
    process.exitCode = anyFailed ? 1 : 0;
  } finally {
    try {
      await cleanup();
    } finally {
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      process.removeListener('SIGHUP', onSighup);
      process.removeListener('exit', onProcessExit);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main()
    .then(() => {
      process.exit(process.exitCode || 0);
    })
    .catch((err) => {
      console.error(`\n[verify-ninja-e2e] ERROR: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    });
}
