#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { verifyIntegratedComparison } from './verify-integrated-comparison.mjs';
import { parseGameFilterArg } from './verify-ninja-e2e.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const selector = (value) => `document.querySelector(${JSON.stringify(value)})`;
const GAMES = ["poe1", "poe2"];
const LOCALES = ["en", "zh-CN", "zh-TW"];
const MOBILE_VARIANTS = [false, true];

// Guarantee an Allies tab independently of which minions the fixture uses.
function withPartyBuff(code) {
  const xml = inflateSync(Buffer.from(code, "base64url")).toString("utf8");
  const party = `<Party destination="All"><ImportedBuffs name="PlayerMods">
1|Party (Aura): Test|Life|BASE|0|0|-
</ImportedBuffs></Party>`;
  const updated = xml.replace(/<Party\b[^>]*\/>/, party);
  assert.ok(updated !== xml, "expected an empty Party element in the experience fixture");
  return deflateSync(updated).toString("base64url");
}

export function resolveExperienceConcurrency(
  argv = process.argv.slice(2),
  env = process.env,
  cpuCount = os.availableParallelism?.() ?? os.cpus().length,
  totalTasks = 12,
) {
  const flag = argv.findIndex((arg) => arg === '--concurrency' || arg.startsWith('--concurrency='));
  const raw = flag < 0 ? env.E2E_CONCURRENCY
    : argv[flag] === '--concurrency' ? argv[flag + 1] : argv[flag].slice('--concurrency='.length);
  const value = Number(raw);
  const fallback = Math.min(4, Math.max(1, Math.floor(cpuCount / 2)));
  const requested = Number.isInteger(value) && value >= 1 ? value : fallback;
  return Math.min(Math.max(1, totalTasks), Math.max(1, requested));
}

export function parseExperienceCliOptions(
  argv = process.argv.slice(2),
  env = process.env,
  cpuCount,
  totalTasks,
) {
  const gameFilter = parseGameFilterArg(argv);
  const gameCount = gameFilter === 'all' ? GAMES.length : 1;
  const taskCount = totalTasks ?? gameCount * LOCALES.length * MOBILE_VARIANTS.length;
  const concurrency = resolveExperienceConcurrency(argv, env, cpuCount, taskCount);
  return { gameFilter, concurrency };
}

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
  let interval = 20;
  while (Date.now() < deadline) {
    const build = await cdp.evaluate(expression);
    if (build) return build;
    await pause(Math.min(interval, Math.max(0, deadline - Date.now())));
    interval = Math.min(80, interval * 2);
  }
  throw new Error(`Timed out: imported scenario build ${expectedBuild.game} ${expectedBuild.locale}`);
}

/** Maintained scenario module; integration may register this with the existing CDP runner. */
export async function verifyBuildExperience({
  cdp,
  viewport,
  referenceCode,
  crossGameCode,
  numericCode,
  expectedBuild,
  previousBuildId,
}) {
  const wait = async (expression, description, timeout = 30000) => {
    const until = Date.now() + timeout;
    let interval = 20;
    while (Date.now() < until) {
      if (await cdp.evaluate(expression)) return;
      await pause(Math.min(interval, Math.max(0, until - Date.now())));
      interval = Math.min(80, interval * 2);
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
  const clickInPlace = async (query) => {
    const point = await cdp.evaluate(
      `(() => { const e = ${selector(query)}; if (!e || e.disabled) throw Error('Missing or disabled ${query}'); const r=e.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2; if(r.width<2 || r.height<2 || x<0 || y<0 || x>${viewport.width} || y>${viewport.height} || !e.contains(document.elementFromPoint(x,y))) throw Error('Occluded in-place ${query}'); return {x,y}; })()`,
    );
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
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
  // Optional workspaces must never change the public digit bindings.
  const navTabs = before.game === "poe2"
    ? ["tree", "skills", "items", "craft", "calcs", "config", "import", "notes"]
    : ["tree", "skills", "items", "calcs", "config", "import", "notes"];
  assert.equal(await cdp.evaluate('document.querySelector("[data-testid=nav-config] + [data-testid=nav-compare] + [data-testid=nav-import]") !== null'),
    true, "Compare follows Config before Import");
  const shortcutFor = (tab) => String(navTabs.indexOf(tab) + 1);
  // Warm the real lazy palette before testing modal policy, so a cold chunk
  // cannot hide a competing overlay until after a short assertion window.
  await key('k', 2);
  await wait(`Boolean(document.querySelector(${JSON.stringify(paletteSelector)}))`, 'warm ordinary palette');
  const paletteTabs = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-command-id^="nav."]'),
    button => [button.dataset.commandId.slice(4), button.querySelector('kbd')?.textContent ?? ''])`);
  const expectedTabs = navTabs.map(tab => [tab, shortcutFor(tab)]);
  const allies = await cdp.evaluate('Boolean(document.querySelector("[data-testid=nav-allies]"))');
  if (expectedBuild.partyBuff) assert.ok(allies, "imported party buff exposes the Allies tab");
  if (allies) expectedTabs.splice(2, 0, ["allies", ""]);
  expectedTabs.splice(expectedTabs.findIndex(([id]) => id === "import"), 0, ["compare", ""]);
  assert.deepEqual(paletteTabs, [["overview", ""], ...expectedTabs], "palette navigation shortcuts");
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
  await key(shortcutFor("calcs"));
  await wait(
    'Boolean(document.querySelector("[data-testid=calcs-open-inspector]"))',
    "advanced Calcs source inspector",
  );
  const waitCalcsCardJump = async (sectionId) => {
    await wait(
      `Boolean(document.querySelector(${JSON.stringify(`[data-section-pill="${sectionId}"][aria-pressed="true"]`)}))`,
      `Calcs selected ${sectionId}`,
    );
    await cdp.evaluate(
      `new Promise((resolve) => {
        const root = document.querySelector("[data-calcs-scroll-root]");
        if (!root) return resolve(true);
        let prev = root.scrollTop;
        let stable = 0;
        const step = () => requestAnimationFrame(() => {
          const cur = root.scrollTop;
          if (Math.abs(cur - prev) < 0.5) {
            if (++stable >= 4) return resolve(true);
          } else {
            stable = 0;
            prev = cur;
          }
          step();
        });
        requestAnimationFrame(() => requestAnimationFrame(step));
      })`,
    );
    await wait(
      `(() => {
        const root = document.querySelector("[data-calcs-scroll-root]");
        const bar = document.querySelector("[data-testid=calcs-sticky-nav]");
        const card = document.getElementById(${JSON.stringify(`calcs-section-card-${sectionId}`)});
        if (!root || !bar || !card) return false;
        const rootR = root.getBoundingClientRect();
        const barR = bar.getBoundingClientRect();
        const cardR = card.getBoundingClientRect();
        const barPinnedOrAtTop = root.scrollTop < 4 || Math.abs(barR.top - rootR.top) <= 2;
        const cardClearOfBar = cardR.top >= barR.bottom - 4;
        const cardVisible = cardR.bottom <= rootR.bottom - 8 || Math.abs(cardR.top - (barR.bottom + 8)) <= 6;
        return barPinnedOrAtTop && cardClearOfBar && cardVisible;
      })()`,
      `Calcs jump to ${sectionId}`,
    );
  };
  if (viewport.mobile) {
    for (const sectionId of ["def_damage_taken", "def_resist"]) {
      const mobileJumpOk = await cdp.evaluate(
        `(() => {
          const sel = document.querySelector("[data-testid=calcs-section-select]");
          if (!sel) return false;
          const r = sel.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          if (r.width < 2 || r.height < 2 || cx < 0 || cy < 0 || cx > ${viewport.width} || cy > ${viewport.height}) return false;
          if (!sel.contains(document.elementFromPoint(cx, cy))) return false;
          sel.value = ${JSON.stringify(sectionId)};
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        })()`,
      );
      assert.equal(mobileJumpOk, true, `mobile sticky section select accessible for ${sectionId}`);
      await waitCalcsCardJump(sectionId);
    }
    await click('[data-testid="calcs-open-inspector"]');
  } else {
    const assertDesktopInspectorClearance = async (contextLabel) => {
      const check = await cdp.evaluate(
        `(() => {
          const bar = document.querySelector("[data-testid=calcs-sticky-nav]");
          const nav = document.querySelector("[data-testid=calcs-section-nav]");
          const cards = document.querySelector("[data-testid=calcs-section-cards]");
          const aside = document.querySelector("[data-testid=calcs-source-inspector]");
          if (!bar || !nav || !cards || !aside) return { ok: false, reason: "missing-elements" };
          const barR = bar.getBoundingClientRect();
          const navR = nav.getBoundingClientRect();
          const cardsR = cards.getBoundingClientRect();
          const asideR = aside.getBoundingClientRect();
          if (navR.right > cardsR.left + 2 || cardsR.right > asideR.left + 2) {
            return { ok: false, reason: "not-three-columns", navRight: navR.right, cardsLeft: cardsR.left, cardsRight: cardsR.right, asideLeft: asideR.left };
          }
          if (navR.top < barR.bottom - 1) {
            return { ok: false, reason: "left-nav-under-sticky-bar", barBottom: barR.bottom, navTop: navR.top };
          }
          if (asideR.top < barR.bottom - 1) {
            return { ok: false, reason: "inspector-under-sticky-bar", barBottom: barR.bottom, asideTop: asideR.top };
          }
          for (const id of ["calcs-open-inspector", "breakdown-sort-toggle", "calcs-source-group-toggle"]) {
            const btn = document.querySelector(\`[data-testid="\${id}"]\`);
            if (!btn) return { ok: false, reason: \`missing-\${id}\` };
            const r = btn.getBoundingClientRect();
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            const hit = document.elementFromPoint(cx, cy);
            if (!hit || !btn.contains(hit)) {
              return { ok: false, reason: \`occluded-\${id}\`, cx, cy, hitTag: hit?.tagName, hitTestId: hit?.closest?.("[data-testid]")?.getAttribute("data-testid") };
            }
          }
          return { ok: true };
        })()`,
      );
      assert.equal(check.ok, true, `${contextLabel}: ${JSON.stringify(check)}`);
    };
    await clickInPlace('[data-section-pill="def_damage_taken"]');
    await waitCalcsCardJump("def_damage_taken");
    await assertDesktopInspectorClearance("after def_damage_taken jump");
    await clickInPlace('[data-section-pill="def_resist"]');
    await waitCalcsCardJump("def_resist");
    await assertDesktopInspectorClearance("after def_resist jump");
    await clickInPlace('[data-testid="calcs-open-inspector"]');
  }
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
      await key(shortcutFor("items"));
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
    await wait(
      `(() => {
        const row = document.querySelector("[data-testid=reference-numbers] tbody tr");
        const calc = window.__WEBPOB_STATE__().calc;
        return row?.cells[1]?.textContent === (calc.fullDps ?? calc.totalDps).toLocaleString(undefined, { maximumFractionDigits: 2 });
      })()`,
      "automatic comparison with updated editor metrics after Items edit",
    );
    const refreshedNumbers = await cdp.evaluate('document.querySelector("[data-testid=reference-numbers]").textContent');
    assert.ok(
      (await cdp.evaluate("window.__WEBPOB_STATE__().history.pastCount")) >
        historyBefore,
    );
    assert.equal(await cdp.evaluate('window.__WEBPOB_STATE__().build.activeItemSetIndex'), editedSet);
    for (const [route, shortcut] of [["skills", shortcutFor("skills")], ["tree", shortcutFor("tree")], ["config", shortcutFor("config")]]) {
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
      assert.equal(await cdp.evaluate('document.querySelector("[data-testid=reference-numbers]")?.textContent'), refreshedNumbers,
        "Unedited navigation retains verified numbers");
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
  await wait('Boolean(document.querySelector("[data-testid=reference-numbers]"))',
    "verified same-game reference with different skills and configuration");
  await wait('Boolean(document.querySelector("[data-testid=compare-power-panel]"))',
    "Compare Power Report panel on summary");
  await inspect("cross-context reference");
  await click('[data-testid="compare-subtab-tree"]');
  await wait('Boolean(document.querySelector("[data-testid=compare-tree-view]"))', "Compare Tree subtab");
  await inspect("reference tree diff");
  await click('[data-testid="compare-subtab-items"]');
  await wait('Boolean(document.querySelector("[data-testid=compare-items-view]"))', "Compare Items subtab");
  await inspect("reference items diff");
  await click('[data-testid="compare-subtab-skills"]');
  await wait('Boolean(document.querySelector("[data-testid=compare-skills-view]"))', "Compare Skills subtab");
  await inspect("reference skills diff");
  await click('[data-testid="compare-subtab-calcs"]');
  await wait('Boolean(document.querySelector("[data-testid=compare-calcs-view]"))', "Compare Calcs subtab");
  await inspect("reference calcs diff");
  await click('[data-testid="compare-subtab-config"]');
  await inspect("reference config differences");
  await click('[data-testid="compare-subtab-summary"]');
  if (crossGameCode) {
    await click('[data-testid="reference-input"]');
    await key("a", process.platform === "darwin" ? 4 : 2);
    await cdp.send("Input.insertText", { text: crossGameCode });
    await click('[data-testid="reference-import"]');
    await wait('document.querySelector("[data-testid=reference-entry-select]")?.options.length === 2 && Boolean(document.querySelector("[data-testid=reference-structural-only]"))',
      "cross-game second reference stays structural");
    await inspect("cross-game reference");
  }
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
    const mobileRoutes = await cdp.evaluate(`Array.from(document.querySelectorAll('.experience-more [data-experience-route]'),
      button => button.dataset.experienceRoute)`);
    assert.ok(mobileRoutes.includes("overview"), "Overview available via More");
    assert.equal(mobileRoutes.includes("allies"), allies, "Allies visibility agrees with the palette");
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
  // Exercise every digit independently of the visible tab order and any autofocus.
  for (const tab of navTabs) {
    await cdp.evaluate("document.activeElement?.blur()");
    await key(shortcutFor(tab));
    await wait(
      `window.__WEBPOB_STATE__().activeTab === ${JSON.stringify(tab)}`,
      `shortcut ${shortcutFor(tab)} opens ${tab}`,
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
    this.socket.addEventListener("close", () => this.close());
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
      this.socket.addEventListener("close", () => reject(Error("CDP closed during connect")), { once: true });
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.socket?.readyState !== WebSocket.OPEN) {
        reject(Error(`CDP is not connected: ${method}`));
        return;
      }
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
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close();
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error("CDP closed"));
    }
    this.pending.clear();
  }
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function runExperienceWorker({ binary, base, fixtures, nextScenario, results, signal }) {
  const port = await freePort();
  signal.throwIfAborted();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "webpob-experience-"));
  const connections = new Set();
  let chrome;
  let exited;
  let startupError;
  const abort = () => {
    for (const cdp of connections) cdp.close();
    chrome?.kill("SIGKILL");
  };
  signal.addEventListener("abort", abort, { once: true });
  const request = async (route) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    });
    if (!response.ok) throw Error(`Chrome endpoint ${route}: HTTP ${response.status}`);
    return response.json();
  };
  try {
    chrome = spawn(binary, [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-dev-shm-usage",
      "--mute-audio",
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      "about:blank",
    ], { stdio: "ignore" });
    chrome.once("error", (error) => { startupError = error; });
    // Register before startup polling: failed launches and early exits must not
    // leave cleanup waiting for an exit event that has already happened.
    exited = new Promise((resolve) => chrome.once("close", resolve));
    const deadline = Date.now() + 15000;
    let version;
    while (!version) {
      signal.throwIfAborted();
      if (startupError) throw startupError;
      if (chrome.exitCode !== null || chrome.signalCode !== null) throw Error("Chrome exited during startup");
      try { version = await request("/json/version"); } catch (error) {
        signal.throwIfAborted();
        if (Date.now() >= deadline) throw Error("Chrome startup failed", { cause: error });
        await pause(100);
      }
    }
    const browser = new Cdp();
    connections.add(browser);
    await browser.connect(version.webSocketDebuggerUrl);
    for (let scenario; (scenario = nextScenario());) {
      signal.throwIfAborted();
      const { index, game, locale, mobile } = scenario;
      const [fixture, reference] = fixtures[game];
      const [cross] = fixtures[game === "poe1" ? "poe2" : "poe1"];
      // A fresh context isolates localStorage, IndexedDB and service workers,
      // even when the same Chrome worker handles consecutive fixture imports.
      const { browserContextId } = await browser.send("Target.createBrowserContext");
      const cdp = new Cdp();
      connections.add(cdp);
      try {
        const { targetId } = await browser.send("Target.createTarget", {
          url: "about:blank", browserContextId,
        });
        const target = (await request("/json/list")).find((entry) => entry.id === targetId);
        assert.ok(target?.webSocketDebuggerUrl, "Scenario target debugger URL");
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
          ...viewport, deviceScaleFactor: 1,
        });
        await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
        await cdp.send("Page.bringToFront").catch(() => {});
        const partyBuff = locale === "zh-TW";
        const activeCode = partyBuff ? withPartyBuff(fixture.pobCode) : fixture.pobCode;
        await cdp.send("Page.navigate", {
          url: `${base}/?lang=${locale}#pob=${activeCode}`,
        });
        const result = await verifyBuildExperience({
          cdp, viewport,
          referenceCode: reference.pobCode,
          crossGameCode: cross.pobCode,
          numericCode: activeCode,
          expectedBuild: {
            game, locale, partyBuff, classId: fixture.className,
            ascendancyId: fixture.ascendancyName, level: fixture.level,
          },
        });
        assert.deepEqual(cdp.errors, [], "page/console errors");
        results[index] = { locale, ...result };
        console.log(`PASS ${game} ${locale} ${mobile ? "mobile" : "desktop"}`);
      } catch (error) {
        if (!signal.aborted) {
          console.error(await cdp.evaluate(
            '({active:window.__WEBPOB_STATE__?.().activeTab, alert:document.querySelector("[data-testid=build-compare] [role=alert]")?.textContent, result:document.querySelector("[data-testid=reference-result]")?.textContent, inputLength:document.querySelector("[data-testid=reference-input]")?.value.length})',
          ).catch(() => null));
        }
        throw error;
      } finally {
        cdp.close();
        connections.delete(cdp);
        // The original assertion error must survive a concurrent browser exit.
        await browser.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      }
    }
  } finally {
    signal.removeEventListener("abort", abort);
    abort();
    if (exited) {
      await Promise.race([
        exited,
        new Promise((resolve) => {
          const timer = setTimeout(resolve, 1500);
          timer.unref?.();
        }),
      ]);
    }
    chrome?.unref?.();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

async function main() {
  const { gameFilter, concurrency: workerCount } = parseExperienceCliOptions();
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const base = process.env.BASE_URL || "http://127.0.0.1:4173";
  const binary =
    process.env.CHROME_BIN ||
    [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
    ].find((file) => fs.existsSync(file));
  assert.ok(binary, "Set CHROME_BIN to an installed Chromium browser");
  const fixtures = Object.fromEntries(GAMES.map((game) => [
    game,
    JSON.parse(fs.readFileSync(path.join(root, `fixtures/ninja/${game}-builds.json`), "utf8")).builds.slice(0, 2),
  ]));
  const games = gameFilter === 'all' ? GAMES : [gameFilter];
  const scenarios = [];
  for (const game of games)
    for (const locale of LOCALES)
      for (const mobile of MOBILE_VARIANTS)
        scenarios.push({ index: scenarios.length, game, locale, mobile });
  const results = new Array(scenarios.length);
  const controller = new AbortController();
  const onSignal = (signal) => {
    process.exitCode = signal === "SIGINT" ? 130 : 143;
    controller.abort(Error(`Experience runner interrupted by ${signal}`));
  };
  const onSigint = () => onSignal("SIGINT");
  const onSigterm = () => onSignal("SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);
  let cursor = 0;
  const workers = Array.from({ length: workerCount }, () => runExperienceWorker({
    binary, base, fixtures, results, signal: controller.signal,
    nextScenario: () => controller.signal.aborted ? undefined : scenarios[cursor++],
  }).catch((error) => {
    // Abort immediately; sibling workers close pending CDP calls and stop
    // taking work, then all workers finish their own resource cleanup.
    controller.abort(error);
    throw error;
  }));
  try {
    await Promise.all(workers);
    controller.signal.throwIfAborted();
    if (process.env.JSON_OUT) fs.writeFileSync(
      process.env.JSON_OUT,
      JSON.stringify({ passed: true, results }, null, 2),
    );
  } finally {
    controller.abort(Error("Experience runner finished"));
    await Promise.allSettled(workers);
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main()
    .then(() => {
      process.exit(process.exitCode || 0);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
