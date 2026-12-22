import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Real worker successes plus deliberate transport-context faults, on isolated CDP pages. */
export async function verifyIntegratedComparison({ cdp, viewport }) {
  const wait = async (expression, description) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (await cdp.evaluate(expression)) return;
      await pause(60);
    }
    const state = await cdp.evaluate('({active:window.__WEBPOB_STATE__?.().activeTab,ready:window.__WEBPOB_STATE__?.().calcReady,modal:document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState,alert:document.querySelector("[data-testid=item-compare-modal] [role=alert]")?.textContent})');
    throw new Error(`Timed out: integrated ${description}; ${JSON.stringify(state)}`);
  };
  const click = async query => {
    await wait(`Array.from(document.querySelectorAll(${JSON.stringify(query)})).some(e=>e.getClientRects().length&&!e.disabled)`, `visible control ${query}`);
    const point = await cdp.evaluate(`(async()=>{
      const query=${JSON.stringify(query)}, deadline=Date.now()+5000;
      let previous='', stable=0;
      while(Date.now()<deadline){
        const e=Array.from(document.querySelectorAll(query)).find(e=>e.getClientRects().length&&!e.disabled);
        if(!e)throw Error('Missing control: '+query);
        e.scrollIntoView({block:'center',inline:'center'});
        await new Promise(resolve=>setTimeout(resolve,50));
        const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        const position=[r.left,r.top,r.width,r.height].map(n=>n.toFixed(1)).join(':');
        const visible=r.width>=2&&r.height>=2&&e.contains(document.elementFromPoint(x,y));
        stable=visible&&previous===position?stable+1:0;previous=position;
        if(stable>=3){
          window.__integratedClickTarget=null;
          document.addEventListener('click',event=>{window.__integratedClickTarget=e.contains(event.target)}, {capture:true,once:true});
          return {x,y};
        }
      }
      throw Error('Control layout did not settle: '+query);
    })()`);
    // Match the maintained Ninja runner: pointer movement refreshes compositor
    // hit testing after scrolling before the press/release pair is dispatched.
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
    assert.equal(await cdp.evaluate('window.__integratedClickTarget'), true, `pointer click missed ${query}`);
    await pause(50);
  };
  const key = async value => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code: /^\d$/.test(value) ? `Digit${value}` : value });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code: /^\d$/.test(value) ? `Digit${value}` : value });
    await pause(60);
  };
  const route = async (digit, name) => {
    const game = await cdp.evaluate('window.__WEBPOB_STATE__?.().build.game');
    const tabs = game === 'poe2'
      ? ['tree', 'skills', 'items', 'craft', 'calcs', 'config', 'import', 'notes']
      : ['tree', 'skills', 'items', 'calcs', 'config', 'import', 'notes'];
    const idx = tabs.indexOf(name);
    await cdp.evaluate('document.activeElement?.blur()');
    await key(idx >= 0 ? String(idx + 1) : digit);
    await wait(`window.__WEBPOB_STATE__?.().activeTab === '${name}'`, name);
  };
  const input = async (query, value) => {
    await cdp.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(query)});if(!e)throw Error('Missing input');const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await pause(60);
  };
  const inspect = async () => {
    assert.equal(await cdp.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true, 'integrated overflow');
    assert.doesNotMatch(await cdp.evaluate('document.body.innerText'), /\bNaN\b|\bundefined\b|\[object Object\]|\[[^\]|]+\|[^\]]+\]/);
  };
  const capture = async label => {
    if (!process.env.SCREENSHOT_DIR) return;
    const game = await cdp.evaluate('window.__WEBPOB_STATE__().build.game');
    const locale = await cdp.evaluate('window.__WEBPOB_STATE__().locale');
    fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.SCREENSHOT_DIR, `${game}-${locale}-${viewport.mobile ? 'mobile' : 'desktop'}-${label}.png`), Buffer.from(data, 'base64'));
  };

  // Faults alter only context envelopes delivered to the candidate modal. The
  // public fixtures, actual calculations, assets and mandatory Ninja run are untouched.
  const installed = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{
    const Native=window.Worker, descriptor=Object.getOwnPropertyDescriptor(Native.prototype,'onmessage');
    window.__candidateProbe={mode:'valid',deliveries:0,delayed:0,buildRequests:{},savedResults:[]};
    window.Worker=class extends Native {
      postMessage(message,...rest){
        if(message.type==='CALC_BATCH'&&message.builds?.some(entry=>entry.key==='candidate'))window.__candidateProbe.batch=structuredClone(message.builds);
        if(message.type==='CALC_BUILD')window.__candidateProbe.buildRequests[message.requestId]=structuredClone(message.build);
        return super.postMessage(message,...rest);
      }
      set onmessage(handler){descriptor.set.call(this,handler ? event=>{
        const probe=window.__candidateProbe, data=event.data;
        if(data?.type==='CALC_BUILD_RESULT'){
          const build=probe.buildRequests[data.requestId];
          if(build)probe.savedResults.push({build,output:structuredClone(data.output)});
          delete probe.buildRequests[data.requestId];
        }
        if(data?.type==='CALC_BUILD_RESULT'&&probe.mode==='pending'){setTimeout(()=>handler(event),800);return;}
        if(data?.type!=='CALC_BATCH_RESULT'||!data.outputs?.baseline||!data.outputs?.candidate||!document.querySelector('[data-testid=item-compare-modal]'))return handler(event);
        probe.deliveries++;
        if(probe.mode==='valid')probe.candidateOutput=structuredClone(data.outputs.candidate);
        const copy=structuredClone(data), output=copy.outputs.candidate, mode=probe.mode;
        if(mode==='missing')delete output.context;
        if(mode==='partial')output.context.status='partial';
        if(mode==='unavailable')output.context.status='unavailable';
        if(mode==='fallback')output.context.resolvedTreeVersion='unresolved';
        if(mode==='wrong-game')output.context.resolvedGame=output.context.resolvedGame==='poe1'?'poe2':'poe1';
        if(mode==='output-game')output.game=output.game==='poe1'?'poe2':'poe1';
        if(mode==='warning')output.warnings.push({code:'TREE_FALLBACK',message:{en:'Synthetic failure',zh:'合成失败'}});
        if(mode==='unknown')output.context.dataRevision=null;
        if(mode==='mismatch')output.context.dataRevision='synthetic-negative-context';
        if(mode==='asset')output.context.assets=output.context.assets.filter(a=>!a.required);
        if(mode==='r2'){output.context.status='partial';output.context.dataRevision=null;output.context.reasons=['DATA_REVISION_UNKNOWN'];}
        if(mode==='nonfinite')output.defence.life=NaN;
        if(mode==='overflow'){copy.outputs.baseline.defence.life=-Number.MAX_VALUE;output.defence.life=Number.MAX_VALUE;}
        if(mode==='delay'){probe.delayed++;delete output.context;setTimeout(()=>handler(new MessageEvent('message',{data:copy})),350);return;}
        handler(new MessageEvent('message',{data:copy}));
      }:null);}
      get onmessage(){return descriptor.get.call(this);}
    };
  })()` });
  try {
    await cdp.send('Page.reload');
    await wait('window.__WEBPOB_STATE__?.().calcReady && !window.__WEBPOB_STATE__().dataLoading', 'ready after reload');
    await click('[data-testid=nav-overview]');
    await wait('document.querySelectorAll("[data-gem-slot] [data-testid=gem-icon]").length > 0', 'overview icons');
    await wait('Array.from(document.querySelectorAll("[data-gem-slot] img")).some(i=>i.complete&&i.naturalWidth>0)', 'overview loaded art');
    assert.equal(await cdp.evaluate(`Array.from(document.querySelectorAll('[data-gem-slot]')).every(w=>{const i=w.querySelector('[data-testid=gem-icon]');return i?.dataset.gemId===w.dataset.gemSlot&&i.dataset.game===w.dataset.gemGame&&i.getAttribute('aria-hidden')==='true'&&i.getBoundingClientRect().width===32})`), true);
    await capture('overview');
    await cdp.evaluate(`document.querySelector('[data-gem-slot] img').dispatchEvent(new Event('error'))`);
    await wait('Boolean(document.querySelector("[data-gem-slot] [data-icon-state=fallback]"))', 'overview image failure fallback');
    await inspect();
    await route('4', 'calcs');
    await wait('Boolean(document.querySelector("[data-testid=calcs-main-skill-damage]"))', 'mounted calcs main skill damage');
    assert.equal(await cdp.evaluate('document.querySelectorAll("[data-testid=calculation-coverage-panel]").length'), 0);
    await inspect();
    await capture('audit');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 860, deviceScaleFactor: 1, mobile: false });
    await cdp.evaluate('window.__candidateProbe.mode="pending"');
    const oldLevel = await cdp.evaluate('Number(document.querySelector("header input[type=number]").value)');
    await input('header input[type=number]', String(oldLevel === 100 ? 99 : oldLevel + 1));
    await wait('document.querySelector("[data-testid=calcs-pending-view]")?.getAttribute("aria-busy") === "true"', 'mounted calcs pending');
    assert.equal(await cdp.evaluate('document.querySelectorAll("[data-testid=calcs-main-skill-damage]").length'), 0);
    await cdp.evaluate('window.__candidateProbe.mode="valid"');
    await wait('window.__WEBPOB_STATE__().calcReady && Boolean(document.querySelector("[data-testid=calcs-main-skill-damage]"))', 'calcs fresh result');
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1 });
    await route('3', 'items');
    const entries = [
      ['equipment', '[data-testid="equipment-compare-Helmet"]'],
      ['flask', '[data-testid="equipment-compare-Flask 1"]'],
      ['jewel', '[data-testid^="jewel-socket-compare-btn-"]'],
      ['drawer', '[data-testid=drawer-candidate-open]'],
    ];
    const checked = [];
    const staticTimeless = async () => {
      const game = await cdp.evaluate('window.__WEBPOB_STATE__().build.game');
      const name = game === 'poe1' ? 'Lethal Pride' : 'Heroic Tragedy';
      const line = game === 'poe1' ? 'Commanded leadership over 10000 warriors under Kaom' : 'Remembrancing 421 songworthy deeds by the line of Vorana';
      if (!await cdp.evaluate('Boolean(document.querySelector("[data-testid=item-compare-modal] textarea[rows=\\"4\\"]"))')) await click('[data-testid=candidate-paste-toggle]');
      await input('[data-testid=item-compare-modal] textarea[rows="4"]', `Rarity: Unique\n${name}\nTimeless Jewel\n--------\n${line}\nHistoric`);
      await click('[data-testid=candidate-parse]');
      await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', 'static Timeless subset numeric pair');
      assert.equal(await cdp.evaluate('(()=>{const b=window.__candidateProbe.batch.find(entry=>entry.key==="candidate").build;return Object.values(b.tree.socketedJewels).some(id=>b.items[id].name==='+JSON.stringify(name)+')})()'), true);
    };
    for (const [entry, opener] of entries) {
      if (entry === 'flask') {
        // The row's second button is its existing active/off toggle. Exercise the
        // actual inactive-flask save behavior without changing store state directly.
        const toggle = '[data-testid="equipment-slot-Flask 1"] button:nth-child(2)';
        const active = await cdp.evaluate(`document.querySelector(${JSON.stringify(toggle)}).className.includes('bg-emerald')`);
        if (active) await click(toggle);
        await wait('window.__WEBPOB_STATE__().calcReady', 'inactive flask calculation');
      }
      if (entry === 'drawer') await click('[data-testid=gear-summary-open]');
      await click(opener);
      await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', `${entry} actual verified pair`);
      if (entry === 'jewel') await staticTimeless();
      assert.ok(await cdp.evaluate('document.querySelectorAll("[data-testid=candidate-delta]").length') > 0);
      assert.equal(await cdp.evaluate('document.querySelector("[data-testid=candidate-save]").disabled'), false);
      if (entry === 'equipment') {
        const initial = await cdp.evaluate('window.__candidateProbe.batch.find(entry=>entry.key==="candidate").build');
        const original = initial.items[initial.equipped.Helmet];
        const locale = await cdp.evaluate('window.__WEBPOB_STATE__().locale');
        if (locale !== 'en') {
          const alias = await cdp.evaluate(`(async()=>{const game=${JSON.stringify(initial.game)},base=${JSON.stringify(original.baseName)};const data=await(await fetch('/data/'+game+${JSON.stringify(locale === 'zh-TW' ? '-i18n-zh-TW.json' : '-bases.json')})).json();return ${locale === 'zh-TW' ? 'data.bases[base]' : 'data.bases[base]?.zh'}})()`);
          assert.ok(alias, 'fixture helmet has an official localized base');
          await input('[list=compare-base-types]', ` ${alias} `);
          await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', 'localized same-base numeric pair');
          const localized = await cdp.evaluate('window.__candidateProbe.batch.find(entry=>entry.key==="candidate").build');
          assert.deepEqual(localized.items[localized.equipped.Helmet], original, 'localized alias changed source metadata');
        }
        await input('[data-candidate-name]', `  ${original.name}  `);
        await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', 'trimmed-name numeric pair');
        assert.equal(await cdp.evaluate('(()=>{const b=window.__candidateProbe.batch.find(entry=>entry.key==="candidate").build;return b.items[b.equipped.Helmet].name})()'), original.name.trim());
      }
      await capture(`${entry}-verified`);
      const quality = '[data-testid=item-compare-modal] [data-candidate-quality]';
      let edit = 0;
      for (const mode of ['missing', 'partial', 'unavailable', 'fallback', 'wrong-game', 'output-game', 'warning', 'unknown', 'mismatch', 'asset', 'r2', 'nonfinite', 'overflow']) {
        await cdp.evaluate(`window.__candidateProbe.mode=${JSON.stringify(mode)}`);
        await input(quality, String(++edit));
        await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "error"', `${entry} ${mode} rejection`);
        assert.equal(await cdp.evaluate('document.querySelectorAll("[data-testid=candidate-delta]").length'), 0, `${entry} ${mode} exposed numbers`);
        assert.equal(await cdp.evaluate('document.querySelector("[data-testid=candidate-save]").disabled'), false);
        assert.ok(await cdp.evaluate('document.querySelector("[data-testid=item-compare-modal] [role=alert]").textContent.length') > 10);
      }
      await cdp.evaluate('window.__candidateProbe.mode="delay"');
      const delayed = await cdp.evaluate('window.__candidateProbe.delayed');
      await input(quality, String(++edit));
      await wait(`window.__candidateProbe.delayed > ${delayed}`, `${entry} obsolete pair captured before fresh edit`);
      await cdp.evaluate('window.__candidateProbe.mode="valid"');
      await input(quality, String(++edit));
      await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', `${entry} fresh pair`);
      await pause(450);
      assert.equal(await cdp.evaluate('document.querySelector("[data-testid=item-compare-modal]").dataset.comparisonState'), 'ready', 'late pair replaced current output');
      const deliveries = await cdp.evaluate('window.__candidateProbe.deliveries');
      await click('[data-testid=candidate-paste-toggle]');
      await pause(180);
      assert.equal(await cdp.evaluate('window.__candidateProbe.deliveries'), deliveries, 'state-only render recalculated');
      await inspect();
      await key('Escape');
      await wait('!document.querySelector("[data-testid=item-compare-modal]")', 'candidate Escape');
      await click(opener);
      await wait('document.querySelector("[data-testid=item-compare-modal]")?.dataset.comparisonState === "ready"', `${entry} reopen`);
      if (entry === 'jewel') await staticTimeless();
      await key('Tab');
      assert.equal(await cdp.evaluate('document.querySelector("[data-testid=item-compare-modal]").contains(document.activeElement)'), true, 'candidate keyboard containment');
      const expectedBuild = await cdp.evaluate('window.__candidateProbe.batch.find(entry=>entry.key==="candidate").build');
      const expectedOutput = await cdp.evaluate('window.__candidateProbe.candidateOutput');
      if (entry === 'flask') {
        assert.equal(await cdp.evaluate('Boolean(window.__candidateProbe.batch.find(entry=>entry.key==="baseline").build.activeFlaskSlots?.["Flask 1"])'), false);
        assert.equal(expectedBuild.activeFlaskSlots['Flask 1'], true);
      }
      await click('[data-testid=candidate-save]');
      await wait('!document.querySelector("[data-testid=item-compare-modal]") && window.__WEBPOB_STATE__().calcReady', `${entry} save/socket`);
      // Items also calculates an independent inactive-set baseline. Correlate the
      // actual saved request by its unique equipped/socketed candidate identity.
      const expectedItem = await cdp.evaluate('(()=>{const pair=window.__candidateProbe.batch,before=pair.find(entry=>entry.key==="baseline").build,after=pair.find(entry=>entry.key==="candidate").build;return Object.keys(after.items).find(id=>!before.items[id])})()');
      assert.ok(expectedItem, 'saved candidate identity');
      const savedExpression = `window.__candidateProbe.savedResults.find(result=>Object.values(result.build.equipped).includes(${JSON.stringify(expectedItem)})||Object.values(result.build.tree.socketedJewels??{}).includes(${JSON.stringify(expectedItem)}))`;
      await wait(`Boolean(${savedExpression})`, `${entry} saved request identity`);
      const saved = await cdp.evaluate(savedExpression);
      assert.deepEqual(saved.build, expectedBuild, `${entry} preview differs from actual saved worker input`);
      const savedOutput = saved.output;
      assert.deepEqual(savedOutput.offence, expectedOutput.offence, `${entry} saved offence differs from preview`);
      assert.deepEqual(savedOutput.defence, expectedOutput.defence, `${entry} saved defence differs from preview`);
      if (entry === 'drawer') {
        assert.equal(await cdp.evaluate('document.querySelector("[data-testid=gear-summary-drawer]").contains(document.activeElement)'), true, 'nested focus return');
        await key('Escape');
        await wait('!document.querySelector("[data-testid=gear-summary-drawer]")', 'drawer Escape');
      }
      checked.push(entry);
    }
    return { auditMounted: true, overviewIcons: true, actualWorkerPairs: checked, contextFaultsPerEntry: 13, lateCompletionRejected: true, stateRenderStable: true, previewSaveBuildAndMetricsEqual: true, inactiveFlaskActivated: true, staticTimelessComparedAndSaved: true };
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: installed.identifier });
  }
}
