import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verifyRejectedSelection, observeUnchangedState } from './v1-observation.mjs';
import { LOCALES, WARBANDS, WARBAND_PATH, restoreFixture, fixtureXml, conduitFixtureXml, pobCode } from './v1-fixtures.mjs';

const data = name => JSON.parse(fs.readFileSync(new URL(`../../apps/web/public/data/${name}`, import.meta.url), 'utf8'));
const treeData = data('poe2-tree-1_0.json');
const treeStringIds = new Set(treeData.nodes.map(n => n.sid).filter(Boolean));
const gems = data('poe2-gems.json').gems;
const gemGameIds = new Set(gems.map(g => g.gid).filter(Boolean));
const buildFixturePath = name => fileURLToPath(new URL(`../../fixtures/poe2-build-planner/${name}`, import.meta.url));
const labels = {
  en: { tree: 'Tree', skills: 'Skills', items: 'Items', import: 'Import / Export', copy: 'Copy XML', title: 'Frenzy Charge Duration', old: 'Accuracy' },
  'zh-CN': { tree: '天赋树', skills: '技能', items: '装备', import: '导入 / 导出', copy: '复制 XML', title: '狂怒球持续时间', old: '命中' },
  'zh-TW': { tree: '天賦樹', skills: '技能', items: '裝備', import: '匯入 / 匯出', copy: '複製 XML', title: '狂怒球持續時間', old: '命中' },
};

// Explicit adapter: lifecycle, isolation, timeout policy, errors and input hit testing
// stay owned by the existing runner. No app-store writes or DOM event synthesis.
export function poe2V1Definitions(adapter) {
  const { functionalViewport, cdpClick, waitForBrowser, inspectFunctionalTab: inspect,
    navButton, visible, setMobileMenu, withClipboardLock, baseUrl } = adapter;
  const state = 'window.__WEBPOB_STATE__()';
  const persisted = "JSON.parse(localStorage.getItem('webpob_state_v1')).build";
  const metrics = 'window.__WEBPOB_TREE_METRICS__';
  const ready = `${state}.calcReady && !${state}.dataLoading`;
  async function wait(cdp, expression, description) {
    try { return await waitForBrowser(cdp, expression, description); }
    catch (error) {
      const context = await cdp.evaluate(`({ state: window.__WEBPOB_STATE__?.(), text: document.body.innerText.slice(-1800), controls: Array.from(document.querySelectorAll('select')).map(e => ({id:e.dataset.testid,value:e.value})) })`);
      throw new Error(`${error.message}; context=${JSON.stringify(context)}`);
    }
  }
  const key = async (cdp, name, code) => {
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
  };
  async function select(cdp, viewport, selector, value) {
    return withClipboardLock(cdp, async () => {
    const locator = visible(selector);
    const { index, current, text } = await cdp.evaluate(`(() => {
      const e = (${locator});
      if (!e || e.disabled || !e.getBoundingClientRect().width) throw Error('Select unavailable');
      const index = Array.from(e.options).findIndex(o => o.value === ${JSON.stringify(value)});
      if (index < 0 || e.options[index].disabled) throw Error('Requested option unavailable');
      if (e.value === ${JSON.stringify(value)}) throw Error('Expected an actual selection change');
      const observation = { events: [] };
      observation.listener = event => { if (event.target === e) observation.events.push({ trusted: event.isTrusted, requested: event.target.value === ${JSON.stringify(value)} }); };
      window.__WEBPOB_E2E_SELECTION__ = observation;
      window.addEventListener('change', observation.listener, true);
      return { index, current: e.selectedIndex, text: e.options[index]?.textContent };
    })()`);
    try {
    assert.ok(index >= 0, `Missing ${selector} option ${value}`);
    // Tab into the native control without opening the platform popup: CDP key
    // events target the page, whereas the macOS native popup owns OS input.
    for (let i = 0; i < 120 && !await cdp.evaluate(`document.activeElement === (${locator})`); i++) await key(cdp, 'Tab', 9);
    assert.equal(await cdp.evaluate(`document.activeElement === (${locator})`), true, 'native select keyboard focus');
    if (!viewport.mobile) {
      for (const char of text) await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: char, unmodifiedText: char });
      await key(cdp, 'Tab', 9);
    } else {
      for (let i = 0; i < Math.abs(index - current); i++) await key(cdp, index > current ? 'ArrowDown' : 'ArrowUp', index > current ? 40 : 38);
      await key(cdp, 'Enter', 13);
    }
    return await wait(cdp, 'window.__WEBPOB_E2E_SELECTION__.events.find(event => event.trusted && event.requested)', 'trusted change for exact requested option');
    } finally {
      await cdp.evaluate("window.removeEventListener('change', window.__WEBPOB_E2E_SELECTION__.listener, true); delete window.__WEBPOB_E2E_SELECTION__;");
    }
    });
  }
  async function tab(cdp, viewport, locale, name) {
    await cdpClick(cdp, viewport, navButton(labels[locale][name]), `${locale} ${name}`);
  }
  async function loaded(cdp, locale) {
    await wait(cdp, `typeof window.__WEBPOB_STATE__ === 'function' && ${ready} && ${state}.build.game === 'poe2' && document.documentElement.lang === ${JSON.stringify(locale)}`, 'PoE 2 Worker and shipped data');
  }
  async function reloadDocument(cdp, locale) {
    await cdp.evaluate('window.__E2E_PRE_RELOAD__ = true');
    await cdp.send('Page.reload');
    await wait(cdp, '!window.__E2E_PRE_RELOAD__', 'document reload');
    await loaded(cdp, locale);
  }
  async function reloadPersisted(cdp, locale) {
    // A reload of #pob reimports its original XML. Clear the import URL before
    // reloading so this actually exercises persisted user edits.
    await cdp.evaluate('window.__E2E_PRE_NAV__ = true');
    await cdp.send('Page.navigate', { url: `${baseUrl}/?lang=${locale}&restore=poe2-regression` });
    await wait(cdp, '!window.__E2E_PRE_NAV__', 'navigation to persisted URL');
    await loaded(cdp, locale);
    await reloadDocument(cdp, locale);
  }
  async function importXml(cdp, locale, xml) {
    const priorId = await cdp.evaluate(`window.__WEBPOB_STATE__?.().build.id ?? null`);
    // The app consumes hash imports on mount. A hash-only navigation would leave
    // the previous build loaded and could falsely pass a transport assertion.
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await wait(cdp, `location.href === 'about:blank'`, 'fresh document for hash import');
    await cdp.send('Page.navigate', { url: `${baseUrl}/?lang=${locale}#pob=${pobCode(xml)}` });
    await loaded(cdp, locale);
    const classId = xml.match(/<Build\b[^>]*className="([^"]*)"/)[1];
    const ascendancy = xml.match(/<Build\b[^>]*ascendClassName="([^"]*)"/)[1];
    await wait(cdp, `${persisted}.tree.treeVersion === '1_0' && ${state}.build.id !== ${JSON.stringify(priorId)} && ${state}.build.classId === ${JSON.stringify(classId)} && ${state}.build.ascendancyId === ${JSON.stringify(ascendancy)} && ${ready}`, 'exact newly imported spec identity and Worker');
  }
  async function tools(cdp, viewport) {
    if (viewport.mobile && !await cdp.evaluate(`Boolean(${visible('[data-testid^="tree-version-select"]')})`))
      await cdpClick(cdp, viewport, `document.querySelector('button:has(svg.lucide-sliders-horizontal)')`, 'Mobile tree tools');
  }
  async function nodePoint(cdp, nodeId) {
    assert.equal(await cdp.evaluate(`${metrics}.centerOnNode(${nodeId})`), true, `Visible node ${nodeId}`);
    // A late tree revision can reframe the allocated nodes during these frames.
    // Recheck the live projection before sending any pointer input.
    return wait(cdp, `(async () => {
      const centered = () => {
        const p = ${metrics}.getNodeClientPos(${nodeId});
        const canvas = document.querySelector('canvas');
        const r = canvas.getBoundingClientRect();
        return p && Math.abs(p.x - (r.left + r.width / 2)) < 2 &&
          Math.abs(p.y - (r.top + r.height / 2)) < 2 &&
          document.elementFromPoint(p.x, p.y) === canvas ? p : null;
      };
      if (!centered()) {
        ${metrics}.centerOnNode(${nodeId});
        return null;
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return centered();
    })()`, `centered reachable node ${nodeId}`);
  }
  async function hover(cdp, point) {
    // A reloaded canvas can sit under an unmoved pointer from the prior document.
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 48, y: point.y + 48 });
    await cdp.evaluate('new Promise(requestAnimationFrame)');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  }
  async function nodeDetails(cdp, viewport, point, nodeId) {
    const expression = `(${visible('[data-testid="tree-node-tooltip"], [data-testid="mobile-node-detail-card"]')})?.innerText`;
    if (viewport.mobile) return wait(cdp, expression, 'rendered mobile node details');
    // Keep moving the real pointer while waiting for hover activation. Chrome can
    // coalesce moves across document/overlay swaps; no tooltip text is synthesized.
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      point = await nodePoint(cdp, nodeId);
      await hover(cdp, point);
      try { return await waitForBrowser(cdp, expression, 'rendered node hover', 700); }
      catch { /* Re-read the target and continue the bounded pointer wait. */ }
    }
    return wait(cdp, expression, 'rendered node details after pointer activation');
  }
  async function allocate(cdp, viewport, nodeId) {
    await nodePoint(cdp, nodeId);
    await cdpClick(cdp, viewport, `document.querySelector('canvas')`, `Allocate real notable ${nodeId}`);
    await wait(cdp, `${persisted}.tree.allocatedNodeIds.includes(${nodeId}) && ${ready}`, `allocated ${nodeId} and Worker`);
    if (viewport.mobile) await cdpClick(cdp, viewport, `document.querySelector('[data-testid="mobile-node-detail-card"] button[aria-label]')`, 'Close allocated node details');
  }
  async function cold(cdp, viewport, locale, version, issues) {
    const build = restoreFixture(version);
    const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (location.origin === ${JSON.stringify(baseUrl)}) { sessionStorage.removeItem('webpob_tab_draft_v1'); localStorage.setItem('webpob_state_v1', ${JSON.stringify(JSON.stringify({ build, locale }))}); }`,
    });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?lang=${locale}` });
    await loaded(cdp, locale);
    await wait(cdp, `${state}.build.id === ${JSON.stringify(build.id)} && ${metrics}?.getVisibleNodeInfo(151)`, 'exact cold build');
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await tools(cdp, viewport);
    assert.equal(await cdp.evaluate(`(${visible('[data-testid^="tree-version-select"]')}).value`), version);
    assert.equal(await cdp.evaluate(`${persisted}.tree.treeVersion`), version);
    const field = locale === 'en' ? 'en' : locale === 'zh-CN' ? 'zh' : 'zhTw';
    const expectedName = version === '1_0' ? labels[locale].title : labels[locale].old;
    await wait(cdp, `${metrics}.getVisibleNodeInfo(151)?.${field} === ${JSON.stringify(expectedName)}`, 'exact version and locale tree overlay');
    assert.ok(await cdp.evaluate(`performance.getEntriesByType('resource').some(e => e.name.includes('poe2-tree-${version}.json'))`), `Missing requested ${version} tree`);
    if (viewport.mobile) await cdpClick(cdp, viewport, `document.querySelector('button:has(svg.lucide-sliders-horizontal)')`, 'Close mobile tree tools');
    // Camera navigation only; hover/inspection itself uses real pointer input.
    const point = await nodePoint(cdp, 151);
    if (viewport.mobile) {
      for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
    const text = await nodeDetails(cdp, viewport, point, 151);
    assert.ok(text.includes(version === '1_0' ? labels[locale].title : labels[locale].old), text);
    assert.match(text, version === '1_0' ? /20%/ : /16%/);
    assert.doesNotMatch(text, version === '1_0' ? /16%|Accuracy|命中/ : /20%|Frenzy|狂怒/);
    const expectedStat = version === '1_0'
      ? { en: '20% increased Frenzy Charge Duration', 'zh-CN': '狂怒球持续时间延长20%', 'zh-TW': '增加20%狂怒球持續時間' }
      : { en: '16% increased Accuracy Rating at Close Range', 'zh-CN': '近程命中值提高16%', 'zh-TW': '在近距離下，增加16%命中值' };
    assert.ok(text.replace(/\s/g, '').includes(expectedStat[locale].replace(/\s/g, '')), 'wrong or untranslated version-specific stat: ' + text);
    await inspect(cdp, `${locale} ${version} details`, issues);
    await reloadDocument(cdp, locale);
    assert.equal(await cdp.evaluate(`${persisted}.tree.treeVersion`), version);
    assert.deepEqual(await cdp.evaluate(`${persisted}.tree.allocatedNodeIds`), build.tree.allocatedNodeIds);
    return { version, text, unseededReload: true };
  }
  async function exported(cdp, viewport, locale) {
    await tab(cdp, viewport, locale, 'import');
    const copyLocator = `Array.from(document.querySelectorAll('main button')).find(b => b.textContent.trim() === ${JSON.stringify(labels[locale].copy)})`;
    await wait(cdp, `Boolean(${copyLocator})`, 'XML export controls');
    await cdp.send('Browser.grantPermissions', { origin: baseUrl, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], ...(cdp.browserContextId ? { browserContextId: cdp.browserContextId } : {}) });
    return withClipboardLock(cdp, async () => {
      await cdp.evaluate("navigator.clipboard.writeText('poe2-regression-sentinel')");
      await cdpClick(cdp, viewport, copyLocator, 'Copy actual XML');
      return wait(cdp, `(async () => { const text = await navigator.clipboard.readText(); return text.includes('<PathOfBuilding2') ? text : null; })()`, 'real exported XML');
    });
  }
  async function classes(cdp, viewport, locale, issues) {
    await importXml(cdp, locale, fixtureXml({ historicalSpec: true }));
    const evidence = [];
    for (const [classId, ascendancy, internal, ascNum] of [['Duelist', 'Knight', 'Duelist2', 2], ['Shadow', 'Assassin', 'Shadow1', 1], ['Shadow', 'Infiltrator', 'Shadow2', 2]]) {
      await setMobileMenu(cdp, viewport, true);
      const prefix = viewport.mobile ? 'mobile' : 'topbar';
      for (const [kind, value] of [['class', classId], ['ascendancy', ascendancy]]) {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="${prefix}-${kind}-select"]')`, `${kind} menu`);
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="${prefix}-${kind}-select-option-${value}"]')`, `Choose ${value}`);
      }
      const selectedTitles = await cdp.evaluate(`['class','ascendancy'].map(kind => document.querySelector('[data-testid="${prefix}-' + kind + '-select"]').innerText)`);
      if (locale !== 'en') for (const title of selectedTitles) assert.match(title, /[\u4e00-\u9fff]/, 'untranslated new class/ascendancy title');
      if (locale === 'zh-CN') {
        const officialNames = { Duelist: '决斗者', Shadow: '暗影', Knight: '骑士', Assassin: '刺客', Infiltrator: '潜行者' };
        for (const [index, name] of [classId, ascendancy].entries()) {
          assert.equal(selectedTitles[index].trim(), officialNames[name], `Wrong official CN title for ${name}`);
        }
      }
      await setMobileMenu(cdp, viewport, false);
      await wait(cdp, `${state}.build.classId === '${classId}' && ${state}.build.ascendancyId === '${ascendancy}' && ${ready}`, 'selected new class and ascendancy');
      assert.ok(await cdp.evaluate(`${persisted}.tree.allocatedNodeIds.includes(${classId === 'Duelist' ? 50986 : 44683})`), 'selected class did not seed its real start node');
      for (const [selector, value] of [['[data-testid^="tree-version-select"]', '0_5'], ['select[aria-label="Tree Spec"], select[aria-label="天赋方案"], select[aria-label="天賦方案"]', '0']]) {
        // A fresh document clears the preceding transient alert before this
        // independent request, and exercises the unloaded historical-tree path.
        await reloadPersisted(cdp, locale);
        await tab(cdp, viewport, locale, 'tree');
        await tools(cdp, viewport);
        const snapshot = `({ build: ${persisted}, history: ${state}.history })`;
        await verifyRejectedSelection({
          hasAlert: () => cdp.evaluate("Boolean(document.querySelector('header [role=alert]'))"),
          snapshot: () => cdp.evaluate(snapshot),
          select: () => select(cdp, viewport, selector, value),
          rejected: async () => {
            const alert = await wait(cdp, "document.querySelector('header [role=alert]')?.innerText", 'fresh unsupported historical request alert');
            assert.match(alert, locale === 'en' ? /class|ascendancy/i : /职业|升华|職業|昇華|升華/);
          },
          settled: before => cdp.evaluate(`(${observeUnchangedState.toString()})(() => ${snapshot}, ${JSON.stringify(before)}, () => ${ready}, requestAnimationFrame, () => performance.now())`),
        });
      }
      // The compatibility banner currently overlaps the mobile top navigation.
      // An unseeded reload clears that transient banner and also verifies persistence.
      await reloadPersisted(cdp, locale);
      assert.equal(await cdp.evaluate(`${state}.build.classId`), classId, 'new class selection did not survive an unseeded reload');
      assert.equal(await cdp.evaluate(`${state}.build.ascendancyId`), ascendancy, 'new ascendancy selection did not survive an unseeded reload');
      const xml = await exported(cdp, viewport, locale);
      const specs = [...xml.matchAll(/<Spec\s[^>]+/g)].map(m => m[0]);
      assert.equal(specs.length, 2);
      for (const spec of specs.filter(s => s.includes('treeVersion="1_0"'))) {
        const id = classId === 'Duelist' ? 3 : 4;
        for (const attr of [`classId="${id}"`, `classInternalId="${id}"`, `ascendClassId="${ascNum}"`, `ascendancyInternalId="${internal}"`]) assert.ok(spec.includes(attr), spec);
      }
      await importXml(cdp, locale, xml);
      assert.equal(await cdp.evaluate(`${state}.build.ascendancyId`), ascendancy);
      await tab(cdp, viewport, locale, 'tree');
      await inspect(cdp, `${locale} ${classId} ${ascendancy}`, issues);
      evidence.push({ classId, ascendancy, selectedTitles, specs });
    }
    await importXml(cdp, locale, fixtureXml({ classId: 'Ranger', ascendancy: 'Pathfinder', nodes: [], historicalSpec: true }));
    const mixedXml = await exported(cdp, viewport, locale);
    const mixedSpecs = [...mixedXml.matchAll(/<Spec\s[^>]+/g)].map(m => m[0]);
    assert.equal(mixedSpecs.length, 2);
    for (const [version, classNum] of [['0_5', 1], ['1_0', 2]]) {
      const spec = mixedSpecs.find(s => s.includes(`treeVersion="${version}"`));
      assert.ok(spec, `Missing mixed-version ${version} spec`);
      for (const attr of [`classId="${classNum}"`, 'classInternalId="2"', 'ascendClassId="2"', 'ascendancyInternalId="Ranger3"']) assert.ok(spec.includes(attr), spec);
    }
    await importXml(cdp, locale, mixedXml);
    assert.equal(await cdp.evaluate(`${persisted}.treeSpecs[0].treeVersion`), '0_5');
    assert.equal(await cdp.evaluate(`${persisted}.treeSpecs[1].treeVersion`), '1_0');
    evidence.push({ classId: 'Ranger', ascendancy: 'Pathfinder', specs: mixedSpecs });
    return evidence;
  }
  async function chooseAscendancyOption(cdp, viewport, nodeId, effectId) {
    assert.equal(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="poe2-warband-choice"], [data-testid="poe2-warband-select"]'))`), false, 'top-left toolbar warband dropdown should be removed');
    const pickerSelector = viewport.mobile
      ? `[data-testid="mobile-ascendancy-choice-list"][data-node-id="${nodeId}"]`
      : `[data-testid="poe2-ascendancy-choice-popover"][data-node-id="${nodeId}"]`;
    if (!await cdp.evaluate(`Boolean(${visible(pickerSelector)})`)) {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        await nodePoint(cdp, nodeId);
        await cdpClick(cdp, viewport, `document.querySelector('canvas')`, `Open in-place ascendancy picker for node ${nodeId}`);
        try {
          await waitForBrowser(cdp, `Boolean(${visible(pickerSelector)})`, `in-place ascendancy picker for node ${nodeId}`, 2500);
          break;
        } catch {
          // Re-center and retry if a tree mount/reframe swallowed the first tap.
        }
      }
      await wait(cdp, `Boolean(${visible(pickerSelector)})`, `in-place ascendancy picker for node ${nodeId}`);
    }
    if (!viewport.mobile) {
      const bounds = await cdp.evaluate(`(() => {
        const pop = document.querySelector('${pickerSelector}')?.getBoundingClientRect();
        const canvas = document.querySelector('canvas')?.getBoundingClientRect();
        return pop && canvas ? {
          withinLeft: pop.left >= canvas.left - 1,
          withinRight: pop.right <= canvas.right + 1,
          withinTop: pop.top >= canvas.top - 1,
          withinBottom: pop.bottom <= canvas.bottom + 1,
        } : null;
      })()`);
      assert.ok(bounds && bounds.withinLeft && bounds.withinRight && bounds.withinTop && bounds.withinBottom, `Popover out of canvas bounds: ${JSON.stringify(bounds)}`);
    }
    const targetSelector = effectId
      ? (viewport.mobile ? `[data-testid="mobile-ascendancy-option-${effectId}"]` : `[data-testid="poe2-ascendancy-option-${effectId}"]`)
      : (viewport.mobile ? '[data-testid="mobile-ascendancy-clear-choice-btn"]' : '[data-testid="poe2-ascendancy-clear-choice-btn"]');
    await cdpClick(cdp, viewport, visible(targetSelector), `Select ascendancy option ${effectId || 'clear'} on node ${nodeId}`);
    if (viewport.mobile) {
      const closeBtn = visible('[data-testid="mobile-node-detail-card"] button[aria-label]');
      if (await cdp.evaluate(`Boolean(${closeBtn})`)) {
        await cdpClick(cdp, viewport, closeBtn, 'Close mobile node details after ascendancy pick');
      }
    } else if (!effectId) {
      const closeBtn = visible('[data-testid="poe2-ascendancy-popover-close"]');
      if (await cdp.evaluate(`Boolean(${closeBtn})`)) {
        await cdpClick(cdp, viewport, closeBtn, 'Close desktop ascendancy popover after clear');
      }
      await wait(cdp, `!(${visible(pickerSelector)})`, 'desktop ascendancy popover closed after clear');
    } else {
      await wait(cdp, `!(${visible(pickerSelector)})`, 'desktop ascendancy popover closed after selection');
    }
  }
  async function warband(cdp, viewport, locale, issues) {
    await importXml(cdp, locale, fixtureXml({ ascendancy: 'Master at Arms', nodes: WARBAND_PATH }));
    const evidence = [];
    let previousNotable = null;
    for (const [effect, ids] of Object.entries(WARBANDS)) {
      await chooseAscendancyOption(cdp, viewport, 635, effect);
      await wait(cdp, `${persisted}.tree.masteryEffects[635] === '${effect}' && ${metrics}.getVisibleNodeInfo(${ids[0]}) && ${ready}`, 'chosen branch and Worker');
      const shown = await cdp.evaluate(`${JSON.stringify(Object.values(WARBANDS).flat())}.filter(id => ${metrics}.getVisibleNodeInfo(id))`);
      assert.deepEqual(shown.sort((a,b) => a-b), [...ids].sort((a,b) => a-b));
      const allocated = await cdp.evaluate(`['allocatedNodeIds','weaponSet1NodeIds','weaponSet2NodeIds','weaponSet3NodeIds'].flatMap(key => ${persisted}.tree[key] ?? [])`);
      if (previousNotable !== null) assert.ok(!allocated.includes(previousNotable), 'obsolete Warband notable was hidden but still allocated');
      for (const effectId of Object.keys(WARBANDS)) assert.ok(!allocated.includes(Number(effectId)), 'effect ID allocated as a node');
      await allocate(cdp, viewport, ids[0]);
      previousNotable = ids[0];
      await tab(cdp, viewport, locale, 'skills');
      const panel = await wait(cdp, `document.querySelector('[data-testid="granted-skills-panel"]')?.innerText`, 'granted skill panel');
      const choice = treeData.nodes.find(n => n.id === 635).ve.find(e => String(e.id) === effect);
      const gem = gems.find(g => g.en === choice.en);
      const skillName = gem ?? choice;
      assert.ok(panel.includes(locale === 'en' ? skillName.en : locale === 'zh-CN' ? skillName.zh : (skillName.zhTw ?? skillName.tw)), panel);
      assert.equal(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="granted-skill-link-btn"]'))`), Boolean(gem), 'catalog availability must match the shipped catalog');
      if (!gem) assert.ok(panel.includes(locale === 'en' ? 'Not in catalog' : locale === 'zh-CN' ? '待词库入库' : '待技能資料更新'), panel);
      if (gem) {
        await cdpClick(cdp, viewport, `document.querySelector('[data-testid="granted-skill-link-btn"]')`, 'Link actual catalog grant');
        await wait(cdp, `${persisted}.skills.some(g => g.gems.some(gem => gem.gemId === '${gem.id}')) && ${ready}`, 'linked grant and Worker');
      }
      await inspect(cdp, `${locale} Warband ${effect}`, issues);
      // Live linker groups are reconciled on clear. Imported PoB groups are
      // intentionally manual, so test this lifecycle before the XML round trip.
      if (gem) {
        await tab(cdp, viewport, locale, 'tree');
        await chooseAscendancyOption(cdp, viewport, 635, '');
        await wait(cdp, `!${persisted}.tree.masteryEffects[635] && !${persisted}.skills.some(g => g.gems.some(gem => gem.gemId === '${gem.id}')) && ${ready}`, 'clear removes the live linked grant');
        assert.ok(!await cdp.evaluate(`${persisted}.tree.allocatedNodeIds.includes(${ids[0]})`), 'clear retained the selected notable');
        await chooseAscendancyOption(cdp, viewport, 635, effect);
        await wait(cdp, `${metrics}.getVisibleNodeInfo(${ids[0]}) && ${ready}`, 'reselected branch');
        await allocate(cdp, viewport, ids[0]);
      }
      const xml = await exported(cdp, viewport, locale);
      assert.ok(xml.includes(`webpobVariantEffects="{635,${effect}}"`));
      await importXml(cdp, locale, xml);
      assert.equal(await cdp.evaluate(`${persisted}.tree.masteryEffects[635]`), effect);
      await reloadPersisted(cdp, locale);
      assert.equal(await cdp.evaluate(`${persisted}.tree.masteryEffects[635]`), effect);
      await tab(cdp, viewport, locale, 'tree');
      await wait(cdp, `${metrics}.getVisibleNodeInfo(${ids[0]})`, 'restored chosen branch');
      evidence.push({ effect, visible: shown, allocatedNotable: ids[0], catalogGem: gem?.id ?? null, liveGrantClearVerified: Boolean(gem) });
    }
    await chooseAscendancyOption(cdp, viewport, 635, '');
    await wait(cdp, `!${persisted}.tree.masteryEffects[635] && ${ready}`, 'cleared Warband');
    assert.ok(!await cdp.evaluate(`${persisted}.tree.allocatedNodeIds.includes(${previousNotable})`), 'clear left obsolete notable allocated');
    assert.deepEqual(await cdp.evaluate(`${JSON.stringify(Object.values(WARBANDS).flat())}.filter(id => ${metrics}.getVisibleNodeInfo(id))`), []);
    // Also exercise direct click-to-allocate + in-place pick on Formative Years (30726 -> 49529 Pit Fighter).
    await chooseAscendancyOption(cdp, viewport, 30726, '49529');
    await wait(cdp, `${persisted}.tree.allocatedNodeIds.includes(30726) && ${persisted}.tree.masteryEffects[30726] === '49529' && ${ready}`, 'Formative Years allocated and Pit Fighter selected in-place');
    return evidence;
  }
  async function skills(cdp, viewport, locale, issues) {
    await importXml(cdp, locale, fixtureXml({ gem: 'Sword Slash' }));
    await tab(cdp, viewport, locale, 'skills');
    const gem = gems.find(g => g.en === 'Sword Slash');
    const title = locale === 'en' ? gem.en : locale === 'zh-CN' ? gem.zh : gem.zhTw;
    await wait(cdp, `document.querySelector('[data-testid="socketed-gem-row"]')?.innerText.includes(${JSON.stringify(title)}) && ${ready}`, 'localized Sword Slash');
    const before = await cdp.evaluate(`${state}.calc`);
    const stored = await cdp.evaluate(persisted);
    assert.equal(stored.skills[0].gems[0].gemId, 'poe2_swordslash');
    assert.equal(stored.skills[0].gems[0].level, 1);
    const weapon = stored.items[stored.equipped['Weapon 1']];
    assert.ok(weapon && JSON.stringify(weapon).includes('Kopis'), 'real Kopis weapon not imported');
    assert.ok(before.hitDps > 0, 'real level 1 attack has no damage');
    const input = `document.querySelector('[data-testid="socketed-gem-row"] input[type="number"][max="40"]')`;
    // Clipboard operations bring another Chrome window forward. Reuse the
    // runner's focus/clipboard mutex while typing into this native control.
    await withClipboardLock(cdp, async () => {
      // Hit the editable text area, outside Chromium's native number spinners.
      await cdpClick(cdp, viewport, input, 'Gem level', { x: -10, y: 0 });
      await wait(cdp, `document.activeElement === (${input})`, 'focused editable gem level');
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
      await cdp.send('Input.insertText', { text: '2' });
      await key(cdp, 'Tab', 9);
    });
    await wait(cdp, `${persisted}.skills[0].gems[0].level === 2 && ${ready} && ${state}.calc.hitDps !== ${before.hitDps}`, 'level 2 real Worker recalculation');
    const after = await cdp.evaluate(`${state}.calc`);
    const expectedRatio = (Math.round(30 * 1.1) + Math.round(56 * 1.1)) / (30 + 56);
    assert.ok(Math.abs(after.hitDps / before.hitDps - expectedRatio) < 0.002, `100% -> 110% expected ${expectedRatio} hit DPS ratio, got ${after.hitDps / before.hitDps}`);
    for (const stat of ['speed', 'critChance', 'critMultiplier', 'hitChance']) assert.equal(after[stat], before[stat], `level comparison changed ${stat}`);
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="inspect-socketed-gem-btn"]')`, 'Inspect Sword Slash details');
    const detail = await wait(cdp, `document.querySelector('[data-testid="engraving-detail-card"][data-gem-id="poe2_swordslash"]')?.innerText`, 'new gem real detail');
    assert.ok(detail.includes(title), detail);
    assert.match(detail, locale === 'en' ? /attack/i : locale === 'zh-CN' ? /攻击/ : /攻擊/);
    assert.match(detail, locale === 'en' ? /melee/i : /近战|近戰/);
    const description = await cdp.evaluate(`document.querySelector('[data-testid="engraving-detail-description"]')?.innerText`);
    assert.ok(description?.length > 10 && (locale === 'en' || /[\u4e00-\u9fff]/.test(description)), 'missing localized gem description');
    await inspect(cdp, `${locale} Sword Slash scaling`, issues);
    return { title, before, after, hitDpsRatio: after.hitDps / before.hitDps, detail, description };
  }
  async function namespaces(cdp, viewport, locale, issues) {
    await importXml(cdp, locale, conduitFixtureXml());
    await tab(cdp, viewport, locale, 'skills');
    // This single-group fixture renders the standalone DPS badge above the
    // gem row after the Skills tab's separate Worker batch completes.
    await wait(cdp, `Boolean(document.querySelector('[data-testid="inspect-socketed-gem-btn"][data-gem-id="poe2_conduit"]') &&
      document.querySelector('[data-testid="skill-group-dps-badge"]'))`, 'imported Conduit skill identity and group DPS');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="inspect-socketed-gem-btn"][data-gem-id="poe2_conduit"]')`, 'Inspect Conduit skill namespace');
    const gemText = await wait(cdp, `document.querySelector('[data-testid="engraving-detail-card"][data-gem-id="poe2_conduit"] h4')?.textContent`, 'Conduit gem title');
    assert.equal(gemText, locale === 'en' ? 'Conduit' : locale === 'zh-CN' ? '能量连接' : '陷阱導雷');
    await inspect(cdp, `${locale} Conduit gem detail`, issues);
    await tab(cdp, viewport, locale, 'items');
    await wait(cdp, `Boolean(document.querySelector('[data-testid="equipment-slot-Ring 1"]'))`, 'imported ring slot');
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="equipment-slot-Ring 1"]')`, 'Inspect namespace modifier ring');
    const expected = locale === 'en'
      ? ['+1 to Level of all Conduit Skills', 'Passives in radius of Conduit can be Allocated without being connected to your tree']
      : locale === 'zh-CN'
        ? ['所有【能量连接】技能等级 +1', '能量连接范围内的天赋无需连接天赋树即可配置']
        : ['所有【陷阱導雷】技能等級 +1', '能量連結範圍內的天賦無須連結天賦樹便進行配置'];
    await wait(cdp, `${JSON.stringify(expected)}.every(line => document.querySelector('main').innerText.includes(line))`, 'distinct skill-level and keystone-radius modifier translations');
    await inspect(cdp, `${locale} namespace item details`, issues);
    await tab(cdp, viewport, locale, 'tree');
    await wait(cdp, `Boolean(${metrics}?.getVisibleNodeInfo(33979))`, 'real Conduit keystone');
    const point = await nodePoint(cdp, 33979);
    if (viewport.mobile) await cdpClick(cdp, viewport, `document.querySelector('canvas')`, 'Inspect real Conduit keystone');
    const nodeText = await nodeDetails(cdp, viewport, point, 33979);
    assert.ok(nodeText.includes(locale === 'en' ? 'Conduit' : locale === 'zh-CN' ? '能量连接' : '能量連結'), nodeText);
    if (locale !== 'en') assert.doesNotMatch(nodeText, /陷阱导雷|陷阱導雷/);
    await inspect(cdp, `${locale} Conduit keystone details`, issues);
    return { gemId: 'poe2_conduit', nodeId: 33979, gemText, modifierLines: expected, nodeText };
  }
  async function buildplanner(cdp, viewport, locale, issues) {
    await importXml(cdp, locale, fixtureXml({ classId: 'Duelist', ascendancy: 'Knight' }));
    await tab(cdp, viewport, locale, 'import');
    await wait(cdp, `Boolean(document.querySelector('[data-testid="poe2-build-planner-panel"]'))`, 'PoE 2 .build planner panel');
    await inspect(cdp, `${locale} .build panel initial`, issues);

    // 1. Upload real Maxroll 1.0 .build fixture via native file input
    const maxrollPath = buildFixturePath('maxroll-1_0-luminary-snapshot.build');
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const fileInput = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '[data-testid="poe2-build-planner-file-input"]',
    });
    assert.ok(fileInput.nodeId > 0, 'missing poe2-build-planner-file-input');
    await cdp.send('DOM.setFileInputFiles', { nodeId: fileInput.nodeId, files: [maxrollPath] });
    await wait(
      cdp,
      `${state}.build.ascendancyId === 'Knight' && ${state}.build.allocatedNodeCount >= 120 && ${ready} && Boolean(document.querySelector('[data-testid="poe2-build-planner-status"]'))`,
      'Maxroll 1.0 .build file upload import',
    );
    const afterUpload = await cdp.evaluate(`${state}.build`);
    assert.equal(afterUpload.classId, 'Duelist');
    assert.equal(afterUpload.ascendancyId, 'Knight');
    assert.ok(afterUpload.skillGroupCount >= 12, `expected >=12 skills, got ${afterUpload.skillGroupCount}`);
    await inspect(cdp, `${locale} .build file upload`, issues);

    // 2. Export .build from the imported build and verify real 1.0 whitelist + no BOM + no Trinket1
    await cdp.evaluate(`(() => {
      window.__E2E_EXPORTED_BUILD__ = null;
      if (!window.__E2E_ORIG_CREATE_OBJECT_URL__) {
        window.__E2E_ORIG_CREATE_OBJECT_URL__ = URL.createObjectURL.bind(URL);
      }
      URL.createObjectURL = (blob) => {
        if (blob && typeof blob.text === 'function') {
          blob.text().then(t => { window.__E2E_EXPORTED_BUILD__ = t; });
        }
        return window.__E2E_ORIG_CREATE_OBJECT_URL__(blob);
      };
    })()`);
    try {
      await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-build-planner-export-btn"]')`, 'Export .build');
      const exportedJson = await wait(cdp, `window.__E2E_EXPORTED_BUILD__`, 'captured exported .build blob');
      assert.equal(exportedJson.startsWith('\uFEFF'), false, 'exported .build must not include UTF-8 BOM');
      const exported = JSON.parse(exportedJson);
      assert.equal(exported.ascendancy, 'Duelist2');
      assert.ok(typeof exported.link === 'string' && /^https?:\/\//.test(exported.link) && !exported.link.includes('#pob='), `unexpected exported link: ${exported.link}`);
      assert.ok(Array.isArray(exported.passives) && exported.passives.length >= 120, `expected >=120 exported passives`);
      for (const entry of exported.passives) {
        const sid = typeof entry === 'string' ? entry : entry.id;
        assert.ok(treeStringIds.has(sid), `exported passive sid not in 1_0 whitelist: ${sid}`);
      }
      assert.ok(Array.isArray(exported.skills) && exported.skills.length >= 10, `expected >=10 exported skills`);
      const exportedGemIds = new Set();
      for (const skill of exported.skills) {
        const gid = typeof skill === 'string' ? skill : skill.id;
        exportedGemIds.add(gid);
        assert.doesNotMatch(gid, /SkillGem.*Support/i, `exported skill gid used synthetic PoB2 key: ${gid}`);
        assert.ok(gemGameIds.has(gid), `exported skill gid not in Gems.lua whitelist: ${gid}`);
        for (const sup of (typeof skill === 'string' ? [] : skill.support_skills ?? [])) {
          const supGid = typeof sup === 'string' ? sup : sup.id;
          exportedGemIds.add(supGid);
          assert.doesNotMatch(supGid, /SkillGem.*Support/i, `exported support gid used synthetic PoB2 key: ${supGid}`);
          assert.ok(gemGameIds.has(supGid), `exported support gid not in Gems.lua whitelist: ${supGid}`);
        }
      }
      for (const expectedGggId of [
        'Metadata/Items/Gem/SkillGemMountedCharge',
        'Metadata/Items/Gems/SupportGemBrutalityTwo',
        'Metadata/Items/Gems/SupportGemMartialTempoTwo',
        'Metadata/Items/Gem/SupportGemInhibitor',
        'Metadata/Items/Gem/SupportGemVoranasSiege',
      ]) {
        assert.ok(exportedGemIds.has(expectedGggId), `exported .build missing real GGG BaseItemTypes.Id ${expectedGggId}`);
      }
      for (const slot of exported.inventory_slots ?? []) {
        assert.notEqual(slot.inventory_id, 'Trinket1', 'exported .build must never use broken Trinket1 slot');
      }
    } finally {
      await cdp.evaluate(`if (window.__E2E_ORIG_CREATE_OBJECT_URL__) { URL.createObjectURL = window.__E2E_ORIG_CREATE_OBJECT_URL__; } delete window.__E2E_EXPORTED_BUILD__;`);
    }

    // 3. Paste raw ZH-TW 1.0 .build JSON into main import textarea and verify weapon sets + socketed jewels
    const zhTwRaw = fs.readFileSync(buildFixturePath('community-1_0-maa-sword-zh-tw.build'), 'utf8');
    await cdp.evaluate(`(() => {
      const el = document.querySelector('[data-testid="main-build-import-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(zhTwRaw)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const importBtnSel = `Array.from(document.querySelectorAll('button')).find(b => b.closest('.pob-panel')?.querySelector('[data-testid="main-build-import-input"]') && /导入|匯入|Import/i.test(b.textContent || ''))`;
    await cdpClick(cdp, viewport, importBtnSel, 'Main import .build JSON');
    await wait(
      cdp,
      `${state}.build.ascendancyId === 'Master at Arms' && (${persisted}?.tree?.weaponSet1NodeIds?.length ?? 0) > 0 && (${persisted}?.tree?.weaponSet2NodeIds?.length ?? 0) > 0 && Object.keys(${state}.build.socketedJewels || {}).length >= 2 && ${ready}`,
      'main textarea raw .build JSON import with weapon sets and jewels',
    );
    await cdpClick(cdp, viewport, `document.querySelector('[data-testid="poe2-build-planner-guide"] summary')`, 'Open .build usage guide');
    const guideText = await wait(cdp, `document.querySelector('[data-testid="poe2-build-planner-guide"]')?.innerText`, 'visible .build usage guide');
    assert.ok(guideText.includes('BuildPlanner'), guideText);
    assert.doesNotMatch(guideText, /C:\\Users\\/i, 'guide must never leak Windows user drive path');
    await inspect(cdp, `${locale} .build raw import & guide`, issues);
    return { exportedAscendancy: 'Duelist2', pastedAscendancy: 'Master at Arms' };
  }
  const scenarios = [
    ['restore', 'Exact 1.0 and historical 0.5 cold restore and reused node 151 tooltip', async (cdp, vp, locale, issues) => {
      const evidence = [];
      for (const version of ['1_0', '0_5']) evidence.push(await cold(cdp, vp, locale, version, issues));
      return evidence;
    }],
    ['classes', 'New class/ascendancy UI, downgrade rejection, XML metadata and reimport', classes],
    ['warband', 'Warband branch visibility, catalog honesty and reload/XML persistence', warband],
    ['skills', 'New Sword Slash localized import and exact level 1 to 2 Worker scaling', skills],
    ['namespaces', 'Conduit skill and keystone titles plus distinct item modifier namespaces', namespaces],
    ['buildplanner', 'PoE 2 1.0 .build file upload, whitelist export and raw JSON import', buildplanner],
  ];
  return scenarios.flatMap(([scenario, title, verify]) => LOCALES.map(locale => [
    'poe2', `fn-poe2-1_0-${scenario}-${locale.toLowerCase()}`, `${title} (${locale})`,
    (port, viewport) => functionalViewport(port, viewport, (cdp, issues) => verify(cdp, viewport, locale, issues)),
  ]));
}
