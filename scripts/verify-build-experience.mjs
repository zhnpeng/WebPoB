#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyIntegratedComparison } from './verify-integrated-comparison.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const selector = (value) => `document.querySelector(${JSON.stringify(value)})`;

// A restored build can finish calculating before a URL import replaces it.
// Match the requested fixture and reject the prior tab's persisted build ID;
// calculation readiness alone does not establish which build is being tested.
export async function waitForExperienceBuild({ cdp, expectedBuild, previousBuildId }) {
  const expression = `(() => {
    const s = window.__WEBPOB_STATE__?.();
    const expected = ${JSON.stringify(expectedBuild)};
    if (!s?.calcReady || s.dataLoading || !s.build?.id ||
        s.build.id.startsWith('sample-') || s.build.id === ${JSON.stringify(previousBuildId ?? null)} ||
        s.locale !== expected.locale || s.build.game !== expected.game ||
        s.build.classId !== expected.classId || s.build.ascendancyId !== expected.ascendancyId ||
        s.build.level !== expected.level) return null;
    return s.build;
  })()`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const build = await cdp.evaluate(expression);
    if (build) return build;
    await pause(100);
  }
  throw new Error(`Timed out: imported scenario build ${expectedBuild.game} ${expectedBuild.locale}`);
}

/** Maintained scenario module; integration may register this with the existing CDP runner. */
export async function verifyBuildExperience({
  cdp,
  viewport,
  referenceCode,
  numericCode,
  expectedBuild,
  previousBuildId,
}) {
  const wait = async (expression, description, timeout = 30000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (await cdp.evaluate(expression)) return;
      await pause(100);
    }
    throw new Error(`Timed out: ${description}`);
  };
  const click = async (query) => {
    const point = await cdp.evaluate(
      `(async () => { const e = ${selector(query)}; if (!e || e.disabled) throw Error('Missing or disabled ${query}'); e.scrollIntoView({block:'center',inline:'center'}); await new Promise(requestAnimationFrame); const r=e.getBoundingClientRect(), x=r.left+r.width/2,y=r.top+r.height/2; if(r.width<2 || r.height<2 || x<0 || y<0 || x>${viewport.width} || y>${viewport.height} || !e.contains(document.elementFromPoint(x,y))) throw Error('Occluded ${query}'); return {x,y}; })()`,
    );
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      ...point,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      clickCount: 1,
      ...point,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      clickCount: 1,
      ...point,
    });
    await pause(80);
  };
  const key = async (key, modifiers = 0) => {
    const code =
      key.length === 1
        ? /\d/.test(key)
          ? `Digit${key}`
          : `Key${key.toUpperCase()}`
        : key;
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code,
      modifiers,
      ...(key === "a" && modifiers ? { commands: ["selectAll"] } : {}),
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      modifiers,
    });
  };
  const inspect = async (label) => {
    const snapshot = await cdp.evaluate(
      `({width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,text:document.body.innerText})`,
    );
    assert.ok(
      snapshot.width <= snapshot.client,
      `${label}: overflow ${snapshot.width}/${snapshot.client}`,
    );
    assert.doesNotMatch(
      snapshot.text,
      /\bNaN\b|\bundefined\b|\[object Object\]|\[[^\]|]+\|[^\]]+\]|\b(?:nav|sidebar|calcs)\.[a-zA-Z_]+/,
      `${label}: text leak`,
    );
  };
  const paletteSelector =
    'input[placeholder*="command"],input[placeholder*="命令"]';
  const blockedPalette = async (dialogSelector) => {
    for (const modifiers of [2, 4]) {
      await key("k", modifiers);
      await pause(60);
      assert.equal(
        await cdp.evaluate(
          `Boolean(document.querySelector(${JSON.stringify(paletteSelector)}))`,
        ),
        false,
        "modal must own Ctrl/Cmd+K",
      );
      assert.equal(
        await cdp.evaluate(
          `document.querySelector(${JSON.stringify(dialogSelector)}).contains(document.activeElement)`,
        ),
        true,
      );
    }
  };
  let before = await waitForExperienceBuild({ cdp, expectedBuild, previousBuildId });
  // Warm the real lazy palette before testing modal policy, so a cold chunk
  // cannot hide a competing overlay until after a short assertion window.
  await key('k', 2);
  await wait(`Boolean(document.querySelector(${JSON.stringify(paletteSelector)}))`, 'warm ordinary palette');
  await key('k', 2);
  await wait(`!document.querySelector(${JSON.stringify(paletteSelector)})`, 'ordinary palette toggles closed');
  await click('[data-testid="nav-overview"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=build-overview]"))',
    "overview",
  );
  await inspect("overview");
  await click('[data-testid="overview-metric-life"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=build-inspector]"))',
    "inspector",
  );
  assert.equal(
    await cdp.evaluate(
      'document.querySelector("[data-testid=build-inspector]").contains(document.activeElement)',
    ),
    true,
  );
  // Tab and Shift+Tab must remain inside the actual mounted drawer.
  for (let i = 0; i < 12; i++) await key("Tab");
  assert.equal(
    await cdp.evaluate(
      'document.querySelector("[data-testid=build-inspector]").contains(document.activeElement)',
    ),
    true,
  );
  for (let i = 0; i < 12; i++) await key("Tab", 8);
  assert.equal(
    await cdp.evaluate(
      'document.querySelector("[data-testid=build-inspector]").contains(document.activeElement)',
    ),
    true,
  );
  await inspect("inspector");
  await blockedPalette('[data-testid="build-inspector"]');
  await key("Escape");
  await wait(
    '!document.querySelector("[data-testid=build-inspector]")',
    "inspector close",
  );
  assert.equal(
    await cdp.evaluate("document.activeElement?.dataset.testid"),
    "overview-metric-life",
  );
  await click('[data-testid="overview-metric-dps"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=inspector-unavailable]"))',
    "unsupported aggregate has no unrelated row",
  );
  await key("Escape");
  if (viewport.mobile) await click('[data-testid="mobile-stats"]');
  await click(
    viewport.mobile
      ? '[role="dialog"] [data-testid="sidebar-inspect-life"]'
      : '[data-testid="sidebar-inspect-life"]',
  );
  await wait(
    'Boolean(document.querySelector("[data-testid=build-inspector]"))',
    "sidebar inspector",
  );
  await key("Tab");
  assert.equal(
    await cdp.evaluate(
      'document.querySelector("[data-testid=build-inspector]").contains(document.activeElement)',
    ),
    true,
  );
  await key("Escape");
  await wait(
    '!document.querySelector("[data-testid=build-inspector]")',
    "sidebar inspector closed",
  );
  if (viewport.mobile) {
    assert.equal(
      await cdp.evaluate(
        'document.querySelector("[role=dialog]").contains(document.activeElement)',
      ),
      true,
    );
    assert.equal(
      await cdp.evaluate(
        'document.querySelectorAll("[data-testid=mobile-stats-close]").length',
      ),
      1,
    );
    await blockedPalette('[role="dialog"]');
    await click('[data-testid="mobile-stats-close"]');
    await wait(
      '!document.querySelector("[role=dialog]")',
      "stats drawer close button",
    );
    await click('[data-testid="mobile-stats"]');
    await wait(
      'Boolean(document.querySelector("[data-testid=mobile-stats-close]"))',
      "stats reopened for Escape",
    );
    await key("Escape");
    await wait(
      '!document.querySelector("[role=dialog]")',
      "stats drawer closed",
    );
    await wait(
      'document.activeElement?.dataset.testid === "mobile-stats"',
      "stats Escape returns focus",
    );
  }
  await key("4");
  await wait(
    'Boolean(document.querySelector("[data-testid=calcs-open-inspector]"))',
    "advanced Calcs source inspector",
  );
  await click('[data-testid="calcs-open-inspector"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=build-inspector]"))',
    "Calcs shared inspector",
  );
  await inspect("Calcs inspector");
  await key("Escape");
  await click('[data-testid="nav-compare"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=reference-input]"))',
    "reference workspace",
  );
  if (numericCode) {
    await click('[data-testid="reference-input"]');
    await cdp.send("Input.insertText", { text: numericCode });
    await click('[data-testid="reference-import"]');
    await wait(
      'Boolean(document.querySelector("[data-testid=reference-numbers]"))',
      "verified matched numeric comparison",
    );
    await inspect("matched numeric reference");
    const referenceTitle = await cdp.evaluate(
      'document.querySelector("[data-testid=reference-result] h2").textContent',
    );
    const historyBefore = await cdp.evaluate(
      "window.__WEBPOB_STATE__().history.pastCount",
    );
    if (viewport.mobile) {
      await click('[data-testid="mobile-more"]');
      await click('.experience-more [data-experience-route="items"]');
    } else {
      await cdp.evaluate("document.activeElement?.blur()");
      await key("3");
    }
    await wait('window.__WEBPOB_STATE__().activeTab === "items"', "edit route");
    assert.equal(
      await cdp.evaluate(
        'document.querySelector("[data-testid=build-compare]") === null && document.querySelector("[data-testid=reference-input]") === null',
      ),
      true,
    );
    const cloneSetSelector = 'button[title="Clone current loadout as new Item Set"],button[title="复制当前配装为新方案"],button[title="複製當前配裝為新方案"]';
    await wait(`Boolean(document.querySelector(${JSON.stringify(cloneSetSelector)}))`, "loaded item editor");
    await click(cloneSetSelector);
    await wait(
      `window.__WEBPOB_STATE__().build.itemSetCount > ${before.itemSetCount}`,
      "equipment set edit",
    );
    const editedSet = await cdp.evaluate('window.__WEBPOB_STATE__().build.activeItemSetIndex');
    const editedLevel = before.level === 100 ? 99 : before.level + 1;
    if (viewport.mobile)
      await click("header button[aria-expanded]:has(svg.lucide-menu)");
    await click('header input[type="number"]');
    await key("a", process.platform === "darwin" ? 4 : 2);
    await cdp.send("Input.insertText", { text: String(editedLevel) });
    await key("Tab");
    if (viewport.mobile)
      await click("header button[aria-expanded]:has(svg.lucide-x)");
    await wait(
      `window.__WEBPOB_STATE__().build.level === ${editedLevel} && window.__WEBPOB_STATE__().calcReady && !window.__WEBPOB_STATE__().dataLoading`,
      "retained active edit",
    );
    if (viewport.mobile) {
      await click('[data-testid="mobile-more"]');
      await click('[data-testid="mobile-more-compare"]');
    } else await click('[data-testid="nav-compare"]');
    await wait(
      'window.__WEBPOB_STATE__().activeTab === "compare"',
      "return to reference",
    );
    assert.equal(
      await cdp.evaluate(
        'document.querySelector("[data-testid=reference-result] h2").textContent',
      ),
      referenceTitle,
    );
    assert.equal(
      await cdp.evaluate(
        'Boolean(document.querySelector("[data-testid=reference-numbers]"))',
      ),
      false,
    );
    assert.ok(
      (await cdp.evaluate("window.__WEBPOB_STATE__().history.pastCount")) >
        historyBefore,
    );
    assert.equal(await cdp.evaluate('window.__WEBPOB_STATE__().build.activeItemSetIndex'), editedSet);
    for (const [route, shortcut] of [["skills", "2"], ["tree", "1"], ["config", "5"]]) {
      if (viewport.mobile) {
        await click('[data-testid="mobile-more"]');
        await click(`.experience-more [data-experience-route="${route}"]`);
      } else {
        await cdp.evaluate("document.activeElement?.blur()");
        await key(shortcut);
      }
      await wait(`window.__WEBPOB_STATE__().activeTab === "${route}"`, `${route} navigation`);
      if (viewport.mobile) {
        await click('[data-testid="mobile-more"]');
        await click('[data-testid="mobile-more-compare"]');
      } else await click('[data-testid="nav-compare"]');
      await wait('window.__WEBPOB_STATE__().activeTab === "compare"', `${route} return`);
      assert.equal(await cdp.evaluate('document.querySelector("[data-testid=reference-result] h2").textContent'), referenceTitle);
      assert.equal(await cdp.evaluate('Boolean(document.querySelector("[data-testid=reference-numbers]"))'), false);
    }
    await click('[data-testid="reference-again"]');
    await wait(
      'Boolean(document.querySelector("[data-testid=reference-numbers]"))',
      "fresh comparison after navigation/edit",
    );
    before = await cdp.evaluate("window.__WEBPOB_STATE__().build");
    await click('[data-testid="reference-clear"]');
    await click('[data-testid="reference-input"]');
    await key("a", process.platform === "darwin" ? 4 : 2);
  }
  await click('[data-testid="reference-input"]');
  await key("a", process.platform === "darwin" ? 4 : 2);
  await cdp.send("Input.insertText", { text: referenceCode });
  assert.equal(
    await cdp.evaluate(
      'document.querySelector("[data-testid=reference-input]").value',
    ),
    referenceCode,
  );
  await click('[data-testid="reference-import"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=reference-result]"))',
    "frozen imported reference",
  );
  assert.deepEqual(
    await cdp.evaluate("window.__WEBPOB_STATE__().build"),
    before,
    "reference import must preserve active build",
  );
  assert.ok(
    await cdp.evaluate(
      'Boolean(document.querySelector("[data-testid=reference-structural-only]"))',
    ),
  );
  await inspect("reference");
  await click('[data-testid="reference-clear"]');
  await wait(
    '!document.querySelector("[data-testid=reference-result]")',
    "clear reference",
  );
  // An import immediately cleared before its worker settles must not republish.
  await click('[data-testid="reference-import"]');
  await click('[data-testid="reference-clear"]');
  await pause(500);
  assert.equal(
    await cdp.evaluate(
      'Boolean(document.querySelector("[data-testid=reference-result]"))',
    ),
    false,
  );
  // Input edits cancel pending requests; malformed input reports failure, preserving active build.
  await click('[data-testid="reference-input"]');
  await key("a", process.platform === "darwin" ? 4 : 2);
  await cdp.send("Input.insertText", { text: "invalid-reference-code" });
  await click('[data-testid="reference-import"]');
  await wait(
    'Boolean(document.querySelector("[data-testid=build-compare] [role=alert]"))',
    "failed import alert",
  );
  assert.deepEqual(
    await cdp.evaluate("window.__WEBPOB_STATE__().build"),
    before,
  );
  await click('[data-testid="reference-clear"]');
  if (viewport.mobile) {
    await click('[data-testid="mobile-more"]');
    await wait(
      'Boolean(document.querySelector("#mobile-more-title"))',
      "mobile More",
    );
    assert.equal(
      await cdp.evaluate(
        'document.querySelector(".experience-more").contains(document.activeElement)',
      ),
      true,
    );
    await inspect("More");
    await blockedPalette(".experience-more");
    await key("Escape");
    assert.equal(
      await cdp.evaluate("document.activeElement?.dataset.testid"),
      "mobile-more",
    );
    await click('[data-testid="mobile-more"]');
    await click('[data-testid="mobile-more-commands"]');
    await wait(
      `document.activeElement === document.querySelector(${JSON.stringify(paletteSelector)})`,
      "More transfers input ownership to palette",
    );
    await cdp.send("Input.insertText", { text: "overview" });
    assert.equal(
      await cdp.evaluate(
        `document.querySelector(${JSON.stringify(paletteSelector)}).value`,
      ),
      "overview",
    );
    await key("Escape");
    await wait(
      `!document.querySelector(${JSON.stringify(paletteSelector)})`,
      "palette closes alone",
    );
    await wait(
      'document.activeElement?.dataset.testid === "mobile-more"',
      "palette returns focus to More",
    );
  }
  await cdp.evaluate("document.activeElement?.blur()");
  await key("k", 2);
  await wait(
    `Boolean(document.querySelector(${JSON.stringify(paletteSelector)}))`,
    "ordinary palette shortcut",
  );
  await key("k", 2);
  await wait(
    `!document.querySelector(${JSON.stringify(paletteSelector)})`,
    "ordinary palette toggles closed",
  );
  // Original shortcuts keep their meaning after adding two workspaces.
  await cdp.evaluate("document.activeElement?.blur()");
  for (const [index, tab] of [
    "tree",
    "skills",
    "items",
    "calcs",
    "config",
    "import",
    "notes",
  ].entries()) {
    await key(String(index + 1));
    await wait(
      `window.__WEBPOB_STATE__().activeTab === ${JSON.stringify(tab)}`,
      `shortcut ${index + 1}`,
    );
  }
  await inspect("shortcuts");
  const integration = await verifyIntegratedComparison({ cdp, viewport });
  return {
    game: before.game,
    viewport: viewport.mobile ? "mobile" : "desktop",
    activeBuildPreserved: true,
    overflow: false,
    inspectorFocus: true,
    referenceIsolation: true,
    numericVerified: Boolean(numericCode),
    integration,
  };
}

class Cdp {
  seq = 0;
  pending = new Map();
  errors = [];
  async connect(url) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        message.error
          ? entry.reject(Error(message.error.message))
          : entry.resolve(message.result);
      }
      if (message.method === "Runtime.exceptionThrown")
        this.errors.push(
          message.params.exceptionDetails.exception?.description ??
            message.params.exceptionDetails.text,
        );
      if (
        message.method === "Runtime.consoleAPICalled" &&
        message.params.type === "error"
      )
        this.errors.push(
          message.params.args
            .map((arg) => arg.description ?? arg.value)
            .join(" "),
        );
      if (
        message.method === "Log.entryAdded" &&
        message.params.entry.level === "error"
      )
        this.errors.push(message.params.entry.text);
    });
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`CDP timeout: ${method}`));
      }, 45000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result?.value;
  }
  close() {
    this.socket?.close();
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error("CDP closed"));
    }
    this.pending.clear();
  }
}
async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const base = process.env.BASE_URL || "http://127.0.0.1:4173";
  const port = await new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "webpob-experience-"));
  const binary =
    process.env.CHROME_BIN ||
    [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
    ].find((file) => fs.existsSync(file));
  assert.ok(binary, "Set CHROME_BIN to an installed Chromium browser");
  const chrome = spawn(
    binary,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const results = [];
  let previousBuildId;
  try {
    const deadline = Date.now() + 15000;
    while (true) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (r.ok) break;
      } catch {}
      if (Date.now() > deadline) throw Error("Chrome startup failed");
      await pause(100);
    }
    for (const game of ["poe1", "poe2"])
      for (const locale of ["en", "zh-CN", "zh-TW"])
        for (const mobile of [false, true]) {
          const fixture = JSON.parse(
            fs.readFileSync(
              path.join(root, `fixtures/ninja/${game}-builds.json`),
              "utf8",
            ),
          ).builds[0];
          const cross = JSON.parse(
            fs.readFileSync(
              path.join(
                root,
                `fixtures/ninja/${game === "poe1" ? "poe2" : "poe1"}-builds.json`,
              ),
              "utf8",
            ),
          ).builds[0];
          const target = await (
            await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
              method: "PUT",
            })
          ).json();
          const cdp = new Cdp();
          try {
            await cdp.connect(target.webSocketDebuggerUrl);
            await cdp.send("Page.enable");
            await cdp.send("Runtime.enable");
            await cdp.send("Log.enable");
            const viewport = {
              width: mobile ? 390 : 1440,
              height: mobile ? 844 : 860,
              mobile,
            };
            await cdp.send("Emulation.setDeviceMetricsOverride", {
              ...viewport,
              deviceScaleFactor: 1,
            });
            await cdp.send("Page.navigate", {
              url: `${base}/?lang=${locale}#pob=${fixture.pobCode}`,
            });
            results.push({
              locale,
              ...(await verifyBuildExperience({
                cdp,
                viewport,
                referenceCode: cross.pobCode,
                numericCode: fixture.pobCode,
                expectedBuild: {
                  game, locale, classId: fixture.className,
                  ascendancyId: fixture.ascendancyName, level: fixture.level,
                },
                previousBuildId,
              })),
            });
            assert.deepEqual(cdp.errors, [], "page/console errors");
            previousBuildId = await cdp.evaluate('window.__WEBPOB_STATE__().build.id');
            console.log(
              `PASS ${game} ${locale} ${mobile ? "mobile" : "desktop"}`,
            );
          } catch (error) {
            console.error(
              await cdp
                .evaluate(
                  '({active:window.__WEBPOB_STATE__?.().activeTab, alert:document.querySelector("[data-testid=build-compare] [role=alert]")?.textContent, result:document.querySelector("[data-testid=reference-result]")?.textContent, inputLength:document.querySelector("[data-testid=reference-input]")?.value.length})',
                )
                .catch(() => null),
            );
            throw error;
          } finally {
            cdp.close();
            await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
          }
        }
    const output = process.env.JSON_OUT;
    if (output)
      fs.writeFileSync(
        output,
        JSON.stringify({ passed: true, results }, null, 2),
      );
  } finally {
    chrome.kill("SIGKILL");
    await new Promise((resolve) => chrome.once("exit", resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
