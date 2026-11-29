import type { Build, BuildConfig } from '@webpob/core';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { applyGenericSpiritSkillToggle, applyRawConfigInput, buildSpiritSkillRows, martialArtistControls, spiritAndChargeControls, spiritSkillStatus, type SpiritBuffKey } from '../utils/combatControls';

export function ConfigTab() {
  const { locale, build, calc, updateConfig, setBuildMeta, transformBuild } = useWebPobStore();
  const cfg = build.config;
  const martialArtist = martialArtistControls(build);
  const spirit = spiritAndChargeControls(build);
  const spiritRows = buildSpiritSkillRows(build, calc);
  const spiritMax = calc?.defence?.spirit ?? 0;
  const spiritReserved = calc?.defence?.spiritReserved ?? spiritRows.reduce((sum, row) => sum + row.reserved, 0);
  const spiritFree = calc?.defence?.spiritUnreserved ?? spiritMax - spiritReserved;
  const spiritOver = spiritFree < 0;
  const spiritPct = spiritMax > 0 ? Math.min(100, Math.max(0, spiritReserved / spiritMax * 100)) : spiritReserved > 0 ? 100 : 0;
  const spiritLabels: Record<SpiritBuffKey, [string, string, string]> = {
    trinity: ['三位一体 / 三相生效 (Trinity：每 30 共鸣总增元素伤，≥250 触发品质加速)', 'Trinity Active (More Ele Dmg per 30 Resonance, ≥250 Quality Speed)', '三相生效 (Trinity：每 30 共鳴更多元素傷害，≥250 觸發品質加速)'],
    elementalconflux: ['元素汇流生效', 'Elemental Conflux Active', '元素匯流生效'],
    fallingthunder: ['霹雳闪 / 崩雷鸣：按消耗暴击球的闪电投射物阶段计算（联动启用暴击球加成）', 'Falling Thunder: Charged Projectiles Mode (scales with Power Charges)', '崩雷鳴：按消耗暴擊球的閃電投射物階段計算（連動啟用暴擊球加成）'],
    chargedstaff: ['充能杖生效', 'Charged Staff Active', '充能長杖生效'],
    chargeregulation: ['能量球调节生效', 'Charge Regulation Active', '能量球調節生效'],
    winddancer: ['风舞者生效', 'Wind Dancer Active', '風舞者生效'],
    scavengedplating: ['装甲回收生效', 'Scavenged Plating Active', '裝甲回收生效'],
    demonform: ['走火入魔生效', 'Demon Form Active', '走火入魔生效'],
  };
  const spiritInputs = {
    trinity: { key: 'configResonanceCount', min: 0, max: 300, step: 30, fallback: 0, label: ['共鸣总值', 'Resonance', '共鳴總值'] },
    winddancer: { key: 'windDancerStacks', min: 0, max: 6, step: 1, fallback: 0, label: ['层数', 'Stages', '層數'] },
    scavengedplating: { key: 'scavengedPlatingStacks', min: 0, max: 12, step: 1, fallback: 0, label: ['层数', 'Stacks', '層數'] },
    demonform: { key: 'demonFormStacks', min: 1, max: 99, step: 1, fallback: 10, label: ['层数', 'Stacks', '層數'] },
  } as const;

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5 max-w-5xl">
      <h2 className="text-base font-bold text-amber-200">{t(locale, 'config.title')}</h2>

      {build.game === 'poe2' && (spirit.visible || spiritRows.length > 0) && (
        <section className="pob-panel min-w-0 max-w-full rounded-lg p-4 space-y-3 text-xs" aria-label={uiText(locale, '精魂与充能技能配置 (Spirit & Charge Mechanics)', 'Spirit & Charge Skill Mechanics', '精魂與充能技能設定 (Spirit & Charge Mechanics)')}>
          <h3 className="break-words font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">{uiText(locale, '精魂与充能技能配置 (Spirit & Charge Mechanics)', 'Spirit & Charge Skill Mechanics', '精魂與充能技能設定 (Spirit & Charge Mechanics)')}</h3>
          <div className={`min-w-0 space-y-2 rounded border p-3 ${spiritOver ? 'border-rose-500/40 bg-rose-950/20 text-rose-200' : 'border-amber-500/30 bg-amber-950/10 text-amber-200'}`} data-spirit-budget="">
            <div className="flex min-w-0 flex-wrap justify-between gap-2 font-mono">
              <span>{uiText(locale, '精魂保留', 'Spirit Reserved', '精魂保留')} {spiritReserved} / {spiritMax}</span>
              <span>{uiText(locale, '可用', 'Free', '可用')} {spiritFree}</span>
            </div>
            <div role="meter" aria-label={uiText(locale, '精魂保留比例', 'Spirit reservation', '精魂保留比例')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={spiritPct}
              aria-valuetext={`${spiritReserved} / ${spiritMax}`} className="h-2 w-full overflow-hidden rounded-full bg-[#0a0c12]">
              <div className={`h-full ${spiritOver ? 'bg-rose-500' : 'bg-amber-500'}`} style={{ width: `${spiritPct}%` }} />
            </div>
          </div>
          {spiritOver && <p role="status" className="min-w-0 break-words rounded border border-rose-500/40 bg-rose-950/20 p-3 leading-relaxed text-rose-200">
            {uiText(locale,
              `已保留 ${spiritReserved} 精魂，超过上限 ${spiritMax}，还需 ${Math.abs(spiritFree)} 精魂。角色导入默认开启所有已插槽技能；请在下方取消勾选实际未使用的精魂增益。`,
              `Reserved Spirit (${spiritReserved}) exceeds maximum Spirit (${spiritMax}) by ${Math.abs(spiritFree)}. Character imports enable all socketed skills by default; uncheck unused Spirit buffs below.`,
              `已保留 ${spiritReserved} 精魂，超過上限 ${spiritMax}，還需 ${Math.abs(spiritFree)} 精魂。角色匯入預設開啟所有已插槽技能；請在下方取消勾選實際未使用的精魂增益。`)}
          </p>}
          {spiritRows.map(row => {
            const key = row.specialKey;
            const input = key && key in spiritInputs ? spiritInputs[key as keyof typeof spiritInputs] : undefined;
            return <div key={`${row.groupId}:${row.instanceId}`} className="min-w-0 max-w-full space-y-2" data-spirit-skill={row.instanceId}>
              <label className="flex min-w-0 flex-wrap items-start gap-2 leading-relaxed">
                <input type="checkbox" checked={row.active} onChange={e => { const enabled = e.target.checked; transformBuild(cur => applyGenericSpiritSkillToggle(cur, row.groupId, row.instanceId, enabled)); }} className="mt-1 shrink-0" />
                <span className="min-w-0 flex-1 basis-40 break-words">{key ? uiText(locale, ...spiritLabels[key]) : localizeText(row.skillName, locale)}
                  {row.count > 1 && <span className="ml-1 font-mono">×{row.count}</span>}
                  {row.supportSpirit > 0 && <span className="ml-1 text-[10px] text-zinc-400">{uiText(locale, `辅助 +${row.supportSpirit} 精魂`, `Supports +${row.supportSpirit} Spirit`, `輔助 +${row.supportSpirit} 精魂`)}</span>}
                </span>
                <span className={`ml-auto max-w-full break-words rounded border border-current/20 px-1.5 py-0.5 text-[10px] font-mono ${row.active && row.activeInWeaponSet && !row.inactiveReason ? 'text-amber-200' : 'text-zinc-400'}`}>{spiritSkillStatus(row, locale)}</span>
              </label>
              {input && <label className="flex min-w-0 flex-wrap items-center gap-2">
                <span>{uiText(locale, input.label[0], input.label[1], input.label[2])}</span>
                <input type="number" className="w-20 min-w-0 max-w-full rounded border border-[#343b54] bg-[#121725] px-2 py-1"
                  min={input.min} max={input.max} step={input.step} value={Number(cfg.rawInputs?.[input.key] ?? input.fallback)}
                  onChange={e => { const value = Math.min(input.max, Math.max(input.min, Math.round(Number(e.target.value) || input.min))); transformBuild(cur => applyRawConfigInput(cur, input.key, value)); }} />
              </label>}
              {key === 'elementalconflux' && <label className="flex min-w-0 flex-wrap items-center gap-2">
                <span>{uiText(locale, '汇流元素', 'Conflux Element', '匯流元素')}</span>
                <select className="min-w-0 max-w-full rounded border border-[#343b54] bg-[#121725] px-2 py-1" value={Number(cfg.rawInputs?.elementalConfluxElement ?? 1)}
                  onChange={e => { const value = Number(e.target.value); transformBuild(cur => applyRawConfigInput(cur, 'elementalConfluxElement', value)); }}>
                  <option value={1}>{uiText(locale, '平均轮转 (1/3 三元素)', 'Average (1/3 All)', '平均輪轉 (1/3 三元素)')}</option>
                  <option value={2}>{uiText(locale, '闪电汇流 (满额雷伤)', 'Lightning Conflux', '閃電匯流 (滿額電傷)')}</option>
                  <option value={3}>{uiText(locale, '冰霜汇流 (满额冰伤)', 'Cold Conflux', '冰霜匯流 (滿額冰傷)')}</option>
                  <option value={4}>{uiText(locale, '火焰汇流 (满额火伤)', 'Fire Conflux', '火焰匯流 (滿額火傷)')}</option>
                </select>
              </label>}
            </div>;
          })}
        </section>
      )}

      {martialArtist.visible && (
        <section className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {uiText(locale, '武圣实战机制 (Martial Artist)', 'Martial Artist Combat Mechanics', '武聖實戰機制 (Martial Artist)')}
          </h3>
          {martialArtist.mountain && (
            <label className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${martialArtist.mountainReady ? '' : 'opacity-60 cursor-not-allowed'}`}>
              <input type="checkbox" checked={martialArtist.mountainReady && Boolean(cfg.haveMountainsTeachings)} disabled={!martialArtist.mountainReady}
                onChange={(e) => updateConfig({ haveMountainsTeachings: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 basis-48 break-words">{uiText(locale, '山之教诲生效 (Mountain\'s Teachings：攻击 +15% 总增 / 眩晕门槛 +50% 总增)', 'Have Mountain\'s Teachings (+15% more Attack Dmg, +50% more Stun Threshold)', '山之教誨生效 (Mountain\'s Teachings：攻擊 +15% 更多 / 暈眩門檻 +50% 更多)')}</span>
              {!martialArtist.mountainReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(locale, '需先点出升华【高山之道】', 'Requires Way of the Mountain', '需先點出昇華【高山之道】')}
                </span>
              )}
            </label>
          )}
          {martialArtist.form && (
            <label className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${martialArtist.formReady ? '' : 'opacity-60 cursor-not-allowed'}`}>
              <input type="checkbox" checked={martialArtist.formReady && Boolean(cfg.hollowFormChannelDps)} disabled={!martialArtist.formReady}
                onChange={(e) => updateConfig({ hollowFormChannelDps: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 basis-48 break-words">{uiText(locale, '虚空魅影：按引导产影并行施放计算实战 DPS（启用暴击球时每次 3 幻影）', 'Hollow Form: Sustained Channel Illusions DPS (3 illusions/cycle w/ Power Charges)', '空無型態：按引導產生幻影並行施放計算實戰 DPS（啟用暴擊球時每次 3 個幻影）')}</span>
              {!martialArtist.formReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(locale, '需启用技能【虚空魅影】', 'Requires Hollow Form skill', '需啟用技能【空無型態】')}
                </span>
              )}
            </label>
          )}
          {martialArtist.bells && (
            <label className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${martialArtist.bellsReady ? '' : 'opacity-60 cursor-not-allowed'}`}>
              <input type="checkbox" checked={martialArtist.bellsReady && Boolean(cfg.hollowBellsTriggerDps)} disabled={!martialArtist.bellsReady}
                onChange={(e) => updateConfig({ hollowBellsTriggerDps: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 basis-48 break-words">{uiText(locale, '虚空钟灵 / 虚空和鸣：按产钟间隔与 0.5s 暴击冷却计算持续触发 DPS', 'Hollow Focus & Resonance: Sustained Bell Spawn & 0.5s Crit Trigger DPS', '空無專注 / 空無共鳴：按產鐘間隔與 0.5 秒暴擊冷卻計算持續觸發 DPS')}</span>
              {!martialArtist.bellsReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(locale, '需启用【虚空钟灵 / 虚空和鸣】', 'Requires Hollow Focus / Resonance', '需啟用【空無專注 / 空無共鳴】')}
                </span>
              )}
            </label>
          )}
          <p className="text-zinc-400 leading-relaxed">
            {uiText(locale, '保持未勾选时，对齐桌面 PoB 2 的单段基准。启用后可模拟幻影并行施放与钟灵持续触发；配合技能段数设置计算完整多段连击。', 'Leave unchecked to match desktop PoB 2\'s single-hit baseline. Enable to model sustained illusion casts and bell triggers; set skill Hits for the full multi-strike sequence.', '保持未勾選時，對齊桌面 PoB 2 的單段基準。啟用後可模擬空無型態的幻影並行施放與空無專注 / 空無共鳴持續觸發；配合技能段數設定計算迴旋擊的完整多段連擊。')}
          </p>
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Combat & Charges */}
        <div className="pob-panel rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {t(locale, 'config.combat')}
          </h3>

          <label className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cfg.usePowerCharges}
                onChange={(e) => updateConfig({ usePowerCharges: e.target.checked })}
                className="accent-amber-500"
              />
              {t(locale, 'config.powerCharges')}
            </span>
            <input
              type="number"
              min={0}
              max={15}
              value={cfg.powerCharges}
              onChange={(e) => updateConfig({ powerCharges: Number(e.target.value) || 0 })}
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cfg.useFrenzyCharges}
                onChange={(e) => updateConfig({ useFrenzyCharges: e.target.checked })}
                className="accent-amber-500"
              />
              {t(locale, 'config.frenzyCharges')}
            </span>
            <input
              type="number"
              min={0}
              max={15}
              value={cfg.frenzyCharges}
              onChange={(e) => updateConfig({ frenzyCharges: Number(e.target.value) || 0 })}
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cfg.useEnduranceCharges}
                onChange={(e) => updateConfig({ useEnduranceCharges: e.target.checked })}
                className="accent-amber-500"
              />
              {t(locale, 'config.enduranceCharges')}
            </span>
            <input
              type="number"
              min={0}
              max={15}
              value={cfg.enduranceCharges}
              onChange={(e) => updateConfig({ enduranceCharges: Number(e.target.value) || 0 })}
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={cfg.onslaught}
              onChange={(e) => updateConfig({ onslaught: e.target.checked })}
              className="accent-amber-500"
            />
            {t(locale, 'config.onslaught')}
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cfg.enemyShocked}
                onChange={(e) => updateConfig({ enemyShocked: e.target.checked })}
                className="accent-amber-500"
              />
              {t(locale, 'config.enemyShocked')}
            </span>
            <input
              type="number"
              min={0}
              max={100}
              value={cfg.shockValue}
              onChange={(e) => updateConfig({ shockValue: Number(e.target.value) || 0 })}
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center justify-between gap-2 pt-1">
            <span className="text-orange-300">
              {uiText(locale, '怒火层数 (Rage, 每层 +1% 攻击总增)', 'Rage Stacks (1% more Attack Dmg each)')}
            </span>
            <input
              type="number"
              min={0}
              max={100}
              value={cfg.rage ?? 0}
              onChange={(e) =>
                updateConfig({ rage: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
              }
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center justify-between gap-2 pt-1">
            <span className="flex items-center gap-2 text-amber-200">
              <input
                type="checkbox"
                checked={Boolean(cfg.fortified)}
                onChange={(e) =>
                  updateConfig({
                    fortified: e.target.checked,
                    fortificationStacks: cfg.fortificationStacks ?? 20,
                  })
                }
                className="accent-amber-500"
              />
              {uiText(locale, '护体层数 (Fortify, 每层 -1% 击中承伤)', 'Fortified (1% less Hit Dmg Taken / stack)')}
            </span>
            <input
              type="number"
              min={0}
              max={40}
              value={cfg.fortificationStacks ?? 20}
              onChange={(e) =>
                updateConfig({
                  fortificationStacks: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                })
              }
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          {build.game === 'poe1' && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#242a3c]">
              <span className="text-sky-300">
                {uiText(locale, '防卫技能 (Guard Skill)', 'Active Guard Skill')}
              </span>
              <select
                value={cfg.activeGuardSkill ?? 'None'}
                onChange={(e) =>
                  updateConfig({
                    activeGuardSkill: e.target.value as NonNullable<BuildConfig['activeGuardSkill']>,
                  })
                }
                className="pob-input rounded px-2 py-1 text-xs"
              >
                <option value="None">{uiText(locale, '无 (None)', 'None')}</option>
                <option value="MoltenShell">
                  {uiText(locale, '熔岩护盾 (Molten Shell Lv.20)', 'Molten Shell (Lv.20)')}
                </option>
                <option value="Steelskin">
                  {uiText(locale, '钢铁之肤 (Steelskin Lv.20)', 'Steelskin (Lv.20)')}
                </option>
                <option value="ArcaneCloak">
                  {uiText(locale, '奥术斗篷 (Arcane Cloak Lv.20)', 'Arcane Cloak (Lv.20)')}
                </option>
              </select>
            </div>
          )}

          {build.game === 'poe1' && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#242a3c]">
              <span className="text-zinc-300">{t(locale, 'config.bandit')}</span>
              <select
                value={build.bandit ?? 'None'}
                onChange={(e) => setBuildMeta({ bandit: e.target.value as Build['bandit'] })}
                className="pob-input rounded px-2 py-1 text-xs"
              >
                <option value="None">Kill All (+1 Skill Point)</option>
                <option value="Alira">Alira (+15% All Res)</option>
                <option value="Oak">Oak (+40 Life)</option>
                <option value="Kraityn">Kraityn (+8% Move Speed)</option>
              </select>
            </div>
          )}

          {build.game === 'poe1' && (
            <div className="space-y-2 pt-2 border-t border-[#242a3c]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-amber-200/90">
                  {uiText(locale, '众神殿·主神 (Major)', 'Pantheon Major')}
                </span>
                <select
                  value={cfg.pantheonMajor ?? 'None'}
                  onChange={(e) =>
                    updateConfig({
                      pantheonMajor: e.target.value as NonNullable<BuildConfig['pantheonMajor']>,
                    })
                  }
                  className="pob-input rounded px-2 py-1 text-xs"
                >
                  <option value="None">{uiText(locale, '无 (None)', 'None')}</option>
                  <option value="BrineKing">
                    {uiText(locale, '惊海之王 (Brine King)', 'Soul of the Brine King')}
                  </option>
                  <option value="Lunaris">
                    {uiText(locale, '月影女神 (Lunaris +1% PDR)', 'Soul of Lunaris (+1% PDR)')}
                  </option>
                  <option value="Solaris">
                    {uiText(locale, '日耀女神 (Solaris +6% PDR)', 'Soul of Solaris (+6% PDR)')}
                  </option>
                  <option value="Arakaali">
                    {uiText(locale, '暗影女皇 (Arakaali)', 'Soul of Arakaali')}
                  </option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-amber-200/90">
                  {uiText(locale, '众神殿·次神 (Minor)', 'Pantheon Minor')}
                </span>
                <select
                  value={cfg.pantheonMinor ?? 'None'}
                  onChange={(e) =>
                    updateConfig({
                      pantheonMinor: e.target.value as NonNullable<BuildConfig['pantheonMinor']>,
                    })
                  }
                  className="pob-input rounded px-2 py-1 text-xs"
                >
                  <option value="None">{uiText(locale, '无 (None)', 'None')}</option>
                  <option value="Abberath">
                    {uiText(locale, '艾贝拉斯 (Abberath)', 'Soul of Abberath')}
                  </option>
                  <option value="Gruthkul">
                    {uiText(locale, '格鲁斯寇 (Gruthkul +5% PDR)', 'Soul of Gruthkul (+5% PDR)')}
                  </option>
                  <option value="Ralakesh">
                    {uiText(locale, '芮勒盖许 (Ralakesh)', 'Soul of Ralakesh')}
                  </option>
                  <option value="Shakari">
                    {uiText(locale, '沙卡丽 (Shakari +5% 混沌减伤)', 'Soul of Shakari (+5% Chaos DR)')}
                  </option>
                  <option value="Tukohama">
                    {uiText(locale, '图克哈玛 (Tukohama +2% 回复/+3% PDR)', 'Soul of Tukohama (+2% Regen / +3% PDR)')}
                  </option>
                  <option value="Garukhan">
                    {uiText(locale, '绝望之母 (Garukhan +5% 移速)', 'Soul of Garukhan (+5% Move Speed)')}
                  </option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Enemy Parameters */}
        <div className="pob-panel rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {t(locale, 'config.enemy')}
          </h3>

          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-300">{t(locale, 'config.enemyType')}</span>
            <select
              value={cfg.enemyIsBoss}
              onChange={(e) => {
                const nextBoss = e.target.value as BuildConfig['enemyIsBoss'];
                const preset =
                  nextBoss === 'Pinnacle'
                    ? { enemyFireResist: 50, enemyColdResist: 50, enemyLightningResist: 50, enemyChaosResist: 30 }
                    : nextBoss === 'Guardian'
                      ? { enemyFireResist: 40, enemyColdResist: 40, enemyLightningResist: 40, enemyChaosResist: 25 }
                      : { enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0 };
                updateConfig({ enemyIsBoss: nextBoss, ...preset });
              }}
              className="pob-input rounded px-2 py-1 text-xs"
            >
              <option value="None">{t(locale, 'config.enemyNormal')}</option>
              <option value="Guardian">{t(locale, 'config.enemyGuardian')}</option>
              <option value="Pinnacle">{t(locale, 'config.enemyPinnacle')}</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-300">{t(locale, 'config.enemyLevel')}</span>
            <input
              type="number"
              min={1}
              max={100}
              value={cfg.enemyLevel}
              onChange={(e) => updateConfig({ enemyLevel: Number(e.target.value) || 84 })}
              className="pob-input rounded w-20 px-2 py-1 text-center font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            {(
              [
                ['enemyFireResist', 'Fire Res %'],
                ['enemyColdResist', 'Cold Res %'],
                ['enemyLightningResist', 'Light Res %'],
                ['enemyChaosResist', 'Chaos Res %'],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">{label}</span>
                <input
                  type="number"
                  value={cfg[field]}
                  onChange={(e) => updateConfig({ [field]: Number(e.target.value) || 0 })}
                  className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Endgame Buffs, Debuffs & Exposure (Phase 6 PoB Parity) */}
      <div className="pob-panel rounded-lg p-4 space-y-3 text-xs">
        <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
          {uiText(locale, '终局战斗增益 / 敌人减益与曝露 (PoB 完整对齐)', 'Endgame Buffs, Debuffs & Exposure')}
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-2.5">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.conditionLowLife)}
              onChange={(e) => updateConfig({ conditionLowLife: e.target.checked })}
              className="accent-rose-500"
            />
            <span>
              {uiText(locale, '处于低血状态 (触发苦痛灵曲 30% 更多法伤)', 'Are you on Low Life? (Pain Attunement)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.buffArcaneSurge)}
              onChange={(e) => updateConfig({ buffArcaneSurge: e.target.checked })}
              className="accent-sky-400"
            />
            <span>
              {uiText(locale, '秘术增强 (+20% 施法速度 / +30% 魔力回复)', 'Arcane Surge (+20% Cast Speed / +30% Mana Regen)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.buffTailwind)}
              onChange={(e) => updateConfig({ buffTailwind: e.target.checked })}
              className="accent-emerald-400"
            />
            <span>
              {uiText(locale, '顺风 (+8% 行动速度 / 攻速施速移速更多)', 'Tailwind (+8% Action Speed)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyIntimidated)}
              onChange={(e) => updateConfig({ enemyIntimidated: e.target.checked })}
              className="accent-orange-400"
            />
            <span>
              {uiText(locale, '敌人被恐吓 (+10% 承受攻击伤害)', 'Enemy Intimidated (+10% Attack Dmg Taken)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyUnnerved)}
              onChange={(e) => updateConfig({ enemyUnnerved: e.target.checked })}
              className="accent-purple-400"
            />
            <span>
              {uiText(locale, '敌人被胆怯 (+10% 承受法术伤害)', 'Enemy Unnerved (+10% Spell Dmg Taken)')}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-purple-200">
              {uiText(locale, '凋零层数 (0–15, 每层+6%混沌承伤)', 'Withered Stacks (0–15)')}
            </span>
            <input
              type="number"
              min={0}
              max={15}
              value={cfg.witheredStacks ?? 0}
              onChange={(e) =>
                updateConfig({ witheredStacks: Math.max(0, Math.min(15, Number(e.target.value) || 0)) })
              }
              className="pob-input rounded w-16 px-2 py-1 text-center font-mono"
            />
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyFireExposure)}
              onChange={(e) => updateConfig({ enemyFireExposure: e.target.checked })}
              className="accent-orange-500"
            />
            <span className="text-orange-300">
              {uiText(locale, '火焰曝露 (-10% 火抗 / 元素使 -35%)', 'Fire Exposure (-10% Fire Res)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyColdExposure)}
              onChange={(e) => updateConfig({ enemyColdExposure: e.target.checked })}
              className="accent-sky-400"
            />
            <span className="text-sky-300">
              {uiText(locale, '冰霜曝露 (-10% 冰抗 / 元素使 -35%)', 'Cold Exposure (-10% Cold Res)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyLightningExposure)}
              onChange={(e) => updateConfig({ enemyLightningExposure: e.target.checked })}
              className="accent-yellow-400"
            />
            <span className="text-yellow-300">
              {uiText(locale, '闪电曝露 (-10% 雷抗 / 元素使 -35%)', 'Lightning Exposure (-10% Light Res)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyBlinded)}
              onChange={(e) => updateConfig({ enemyBlinded: e.target.checked })}
              className="accent-cyan-400"
            />
            <span className="text-cyan-200">
              {uiText(locale, '敌人被致盲 (-20% 敌人命中, 提升闪避率)', 'Enemy Blinded (-20% Enemy Accuracy)')}
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cfg.enemyTaunted)}
              onChange={(e) => updateConfig({ enemyTaunted: e.target.checked })}
              className="accent-amber-400"
            />
            <span className="text-amber-200">
              {uiText(locale, '敌人被嘲讽 (触发冠军 Worthy Foe 等增伤/必中)', 'Enemy Taunted (Worthy Foe)')}
            </span>
          </label>
        </div>
      </div>

      {/* Custom Modifiers (Supports EN & ZH!) */}
      <div className="pob-panel rounded-lg p-4 space-y-2">
        <h3 className="text-xs font-bold text-amber-300">{t(locale, 'config.customMods')}</h3>
        <p className="text-[11px] text-zinc-400">{t(locale, 'config.customModsHint')}</p>
        <textarea
          rows={6}
          value={cfg.customMods}
          onChange={(e) => updateConfig({ customMods: e.target.value })}
          placeholder={'最大生命 +100\n闪电伤害提高 30%\n+25% to Global Critical Strike Multiplier'}
          className="pob-input w-full rounded p-3 text-xs font-mono"
        />
      </div>
    </div>
  );
}
