import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  FileCode2,
  Globe,
  LibraryBig,
  Link2,
  LoaderCircle,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  buildCharacterWindowUrls,
  buildToPobXml,
  CharacterImportError,
  encodeBuildToPobCode,
  fetchCharacterProfileBuildWithDiagnostics,
  fetchRemoteBuildCode,
  fetchWeGamePoe2BuildWithDiagnostics,
  importBuildFromCode,
  importBuildFromPoe2BuildPlanner,
  isMaxrollPoe2PlannerUrl,
  isPoe2BuildPlannerJson,
  isWeGamePoe2ShareUrl,
  parseCharacterJsonToBuildWithDiagnostics,
  parsePoeNinjaCharacterUrl,
  type PoeRealm,
} from '@webpob/codec';
import type { Build, SkippedGemDiagnostic } from '@webpob/core';
import { t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { normalizeReferenceInput } from '../utils/referenceComparison';
import { handoffBuildToCompare } from '../utils/compareHandoff';
import { importBuildInWorker, importMaxrollPoe2PlannerInWorker, importWeGameBuildInWorker } from '../workers/importPobWorkerClient';
import { formatRemoteImportError } from '../utils/importErrors';
import {
  classifyBuildImportInput,
  commitGuardedBuildImport,
  createImportOpController,
  formatBuildImportKindBadge,
  formatImportReplaceRejectedMessage,
  isCustomCorsProxyUrl,
  normalizeBuildImportInput,
  type ImportOpGuard,
} from '../utils/importInputHelpers';
import { loadAndFetchMaxrollPoe2Planner } from '../utils/poe2/importMaxrollPlanner';
import { formatCharacterImportError, getPoe2InternationalImportGuidance } from '../utils/characterImportErrorText';
import {
  formatPoe2BuildPlannerImportStatus,
  Poe2BuildPlannerPanel,
  SkippedGemsNotice,
  type Poe2BuildPlannerImportDiagnosticsLike,
} from './poe2/Poe2BuildPlannerPanel';

import { CURATED_PRESETS, PRESET_XML, type CuratedPresetMeta } from '../data/curatedPresets';

const badgeStyles = {
  amber: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
  emerald: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
  sky: 'border-sky-500/35 bg-sky-500/10 text-sky-200',
};

let lastConsumedImportFocusNonce = 0;
const importOpController = createImportOpController();

export function ImportExportTab() {
  const {
    locale,
    build,
    importFocusNonce,
    savedBuildCount,
    openBuildLibraryModal,
    corsProxyUrl,
    setCorsProxyUrl,
    replaceBuild,
    updatePoe2PlannerMeta,
    setPoe2PlannerSlotNote,
    loadSampleBuild,
    ensureOfficialDataLoaded,
    ensureBuildCodecDataLoaded,
    ensureSecondaryDataLoaded,
    ensureLocaleOverlayLoaded,
  } = useWebPobStore();

  const [importInput, setImportInput] = useState('');
  const [proxyOpen, setProxyOpen] = useState(() => isCustomCorsProxyUrl(corsProxyUrl));
  const importBadge = useMemo(() => {
    const { kind, detail } = classifyBuildImportInput(importInput);
    return formatBuildImportKindBadge(kind, locale, detail);
  }, [importInput, locale]);
  const importTextareaRef = useRef<HTMLTextAreaElement>(null);
  const mountedRef = useRef(true);
  const activeImportOpRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [inputInvalid, setInputInvalid] = useState(false);
  const [message, setMessage] = useState<{
    ok: boolean;
    text: string;
    plannerSummary?: { name: string; diagnostics: Poe2BuildPlannerImportDiagnosticsLike };
  } | null>(null);
  const [importNotice, setImportNotice] = useState<{ skippedGems: SkippedGemDiagnostic[]; planner: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  // Curated Build Presets Gallery
  const [presetFilter, setPresetFilter] = useState<'all' | 'poe1' | 'poe2'>('all');
  const [presetStatus, setPresetStatus] = useState<{ ok: boolean; presetId: string; text: string } | null>(null);
  const [loadingPresetId, setLoadingPresetId] = useState<string | null>(null);

  // Raw PoB XML Inspector
  const [xmlOpen, setXmlOpen] = useState(false);
  const [xmlCopied, setXmlCopied] = useState(false);

  // Character Profile Importer (GGG International / Tencent CN + Zero-Proxy JSON)
  const [realm, setRealm] = useState<PoeRealm>('pc');
  const [accountName, setAccountName] = useState('');
  const [characterName, setCharacterName] = useState('');
  const [passivesJsonInput, setPassivesJsonInput] = useState('');
  const [itemsJsonInput, setItemsJsonInput] = useState('');
  const [poe2JsonInput, setPoe2JsonInput] = useState('');
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [charMsg, setCharMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [charSkippedGems, setCharSkippedGems] = useState<SkippedGemDiagnostic[]>([]);
  const [charLoading, setCharLoading] = useState(false);
  const [plannerLoading, setPlannerLoading] = useState(false);
  const importBusy = loading || charLoading || loadingPresetId !== null || plannerLoading;
  const isPoe2 = build.game === 'poe2';
  const poe2Guidance = getPoe2InternationalImportGuidance(locale);

  const directJsonUrls = useMemo(() => {
    if (isPoe2 || !accountName.trim() || !characterName.trim()) return null;
    return buildCharacterWindowUrls({
      realm,
      accountName,
      characterName,
    });
  }, [isPoe2, realm, accountName, characterName]);

  const focusImportTextarea = useCallback(() => {
    const textarea = importTextareaRef.current;
    textarea?.focus({ preventScroll: true });
    textarea?.scrollIntoView({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'center',
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      importOpController.invalidateIfActive(activeImportOpRef.current);
      activeImportOpRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (importFocusNonce > 0 && importFocusNonce !== lastConsumedImportFocusNonce) {
      lastConsumedImportFocusNonce = importFocusNonce;
      focusImportTextarea();
    }
  }, [importFocusNonce, focusImportTextarea]);

  const shareCode = useMemo(() => encodeBuildToPobCode(build), [build]);
  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return `#pob=${shareCode}`;
    return `${window.location.origin}${window.location.pathname}#pob=${shareCode}`;
  }, [shareCode]);
  const xmlPreview = useMemo(() => buildToPobXml(build), [build]);
  const xmlLineCount = useMemo(() => xmlPreview.split('\n').length, [xmlPreview]);
  const xmlByteSize = useMemo(() => new TextEncoder().encode(xmlPreview).length, [xmlPreview]);
  const visiblePresets = useMemo(
    () => (presetFilter === 'all' ? CURATED_PRESETS : CURATED_PRESETS.filter((p) => p.game === presetFilter)),
    [presetFilter],
  );

  const invalidatePendingImport = () => {
    importOpController.invalidateIfActive(activeImportOpRef.current);
    activeImportOpRef.current = null;
    setLoading(false);
  };

  const handleLoadSample = async (game: Build['game']) => {
    invalidatePendingImport();
    setLoadingPresetId(`sample-${game}`);
    try {
      await loadSampleBuild(game);
    } finally {
      if (mountedRef.current) setLoadingPresetId(null);
    }
  };

  const handleLoadPreset = async (preset: CuratedPresetMeta) => {
    invalidatePendingImport();
    const xml = PRESET_XML[preset.id];
    if (!xml) return;
    setLoadingPresetId(preset.id);
    setPresetStatus(null);
    const startState = useWebPobStore.getState();
    const expectedMutationSeq = startState.getBuildMutationSeq();
    const expectedSessionEpoch = startState.buildSessionEpoch;
    try {
      await Promise.all([
        ensureOfficialDataLoaded(preset.game, 'latest', { forUrlImport: true }),
        ensureBuildCodecDataLoaded(preset.game),
        ensureSecondaryDataLoaded(preset.game),
      ]);
      if (!mountedRef.current) return;
      const { build: imported } = importBuildFromCode(xml);
      const applied = await replaceBuild(imported, {
        expectedMutationSeq,
        expectedSessionEpoch,
        isCancelled: () => !mountedRef.current,
      });
      if (!mountedRef.current) return;
      if (!applied) {
        setPresetStatus({
          ok: false,
          presetId: preset.id,
          text: formatImportReplaceRejectedMessage(locale),
        });
        return;
      }
      setPresetStatus({
        ok: true,
        presetId: preset.id,
        text:
          uiText(
            locale,
            `已加载模板「${preset.titleZh}」：${imported.name}（${imported.tree.allocatedNodeIds.length} 天赋点 / ${Object.keys(imported.equipped).length} 件装备）`,
            `Loaded "${preset.titleEn}": ${imported.name} (${imported.tree.allocatedNodeIds.length} passives, ${Object.keys(imported.equipped).length} items)`,
            `已載入範本「${preset.titleZhTw}」：${imported.name}（${imported.tree.allocatedNodeIds.length} 天賦點 / ${Object.keys(imported.equipped).length} 件裝備）`,
          ),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setPresetStatus({
        ok: false,
        presetId: preset.id,
        text: `${uiText(locale, '模板加载失败', 'Failed to load preset', '範本載入失敗')} · ${formatRemoteImportError(err, locale)}`,
      });
    } finally {
      if (mountedRef.current) setLoadingPresetId(null);
    }
  };

  const [manualCopy, setManualCopy] = useState<'xml' | 'code' | 'url' | null>(null);
  const copyExport = async (kind: 'xml' | 'code' | 'url') => {
    const value = kind === 'xml' ? xmlPreview : kind === 'url' ? shareUrl : shareCode;
    const markCopied = kind === 'xml' ? setXmlCopied : kind === 'url' ? setCopiedLink : setCopied;
    try {
      await navigator.clipboard.writeText(value);
      setManualCopy(null);
      markCopied(true);
      setTimeout(() => markCopied(false), 1800);
    } catch {
      markCopied(false);
      setManualCopy(kind);
    }
  };
  const copyFallback = manualCopy && (
    <label className="block text-xs text-amber-300">
      <span role="alert">{uiText(locale, '无法访问剪贴板，请手动复制下方内容。', 'Clipboard unavailable. Select and copy the text below.', '無法存取剪貼簿，請手動複製下方內容。')}</span>
      <textarea readOnly rows={3} onFocus={event => event.currentTarget.select()}
        value={manualCopy === 'xml' ? xmlPreview : manualCopy === 'url' ? shareUrl : shareCode}
        className="pob-input mt-1 w-full rounded p-2 text-xs font-mono break-all" />
    </label>
  );

  const ensurePoe2DataReady = async (treeVersion?: string) => {
    await Promise.all([
      ensureOfficialDataLoaded('poe2', treeVersion || 'latest', { forUrlImport: true }),
      ensureBuildCodecDataLoaded('poe2'),
      ensureSecondaryDataLoaded('poe2'),
      Promise.resolve(ensureLocaleOverlayLoaded('poe2', locale)).catch(() => undefined),
    ]);
  };

  const handlePoe2BuildPlannerImport = async (imported: Build): Promise<boolean> => {
    invalidatePendingImport();
    setPlannerLoading(true);
    try {
      return await replaceBuild(imported, { autoPickBestSkill: true });
    } finally {
      if (mountedRef.current) setPlannerLoading(false);
    }
  };

  const decodeImportInputToBuild = async (raw: string, guard: ImportOpGuard, comparison: boolean) => {
    const { isCancelled } = guard;
    const effectiveProxy = corsProxyUrl.trim() ||
      (typeof window !== 'undefined' ? `${window.location.origin}/api/proxy` : '');
    if (isPoe2BuildPlannerJson(raw)) {
      // Planner JSON has no worker decoder. Populate only the versioned codec
      // registries here, without activating a tree or publishing editor changes.
      if (comparison) {
        const data = await import('@webpob/data');
        await Promise.all([
          data.loadOfficialTree('poe2', '/data'),
          data.loadOfficialClasses('poe2', '/data'),
          data.loadOfficialGems('poe2', '/data'),
          data.loadOfficialBaseItems('poe2', '/data'),
          data.loadOfficialUniques('poe2', '/data'),
          data.loadOfficialPoe2Runes('/data'),
        ]);
      } else await ensurePoe2DataReady('latest');
      if (isCancelled()) return;
      let result = importBuildFromPoe2BuildPlanner(raw, { locale });
      if (result.diagnostics.skippedPassives.length > 0) {
        if (comparison) await (await import('@webpob/data')).loadOfficialTree('poe2', '/data', '0_5');
        else await ensurePoe2DataReady('0_5');
        if (isCancelled()) return;
        result = importBuildFromPoe2BuildPlanner(raw, { locale });
      }
      return { kind: 'planner' as const, ...result };
    }
    if (isWeGamePoe2ShareUrl(raw)) {
      if (comparison) {
        // The isolated worker returns only Build. Its codec records skippedGems.length
        // in this generated line. Read it only for freshly decoded WeGame shares.
        const result: { build: Build; skippedGems?: SkippedGemDiagnostic[] } =
          await importWeGameBuildInWorker(raw, effectiveProxy);
        const skippedGemsCount = result.skippedGems?.length ?? Number(result.build.notes?.match(/^Skipped unrecognized gems \((\d+)\):/m)?.[1] ?? 0);
        return { kind: 'wegameReference' as const, build: result.build, skippedGemsCount };
      }
      await Promise.all([
        ensureOfficialDataLoaded('poe2', 'latest', { forUrlImport: true }),
        ensureBuildCodecDataLoaded('poe2'),
        ensureSecondaryDataLoaded('poe2'),
      ]);
      if (isCancelled()) return;
      return { kind: 'wegame' as const, ...await fetchWeGamePoe2BuildWithDiagnostics(raw, effectiveProxy) };
    }
    if (isMaxrollPoe2PlannerUrl(raw)) {
      if (comparison) return { kind: 'worker' as const, ...await importMaxrollPoe2PlannerInWorker(raw, effectiveProxy) };
      const imported = await loadAndFetchMaxrollPoe2Planner(raw, effectiveProxy, {
        ensureOfficialDataLoaded: (game, treeVersion) =>
          ensureOfficialDataLoaded(game, treeVersion, { forUrlImport: true }),
        ensureBuildCodecDataLoaded,
        ensureSecondaryDataLoaded,
      });
      return { kind: 'maxroll' as const, build: imported };
    }
    const ninjaChar = parsePoeNinjaCharacterUrl(raw);
    if (ninjaChar) {
      setInputInvalid(true);
      setMessage({
        ok: false,
        text: uiText(
          locale,
          `检测到 poe.ninja 角色详情页链接（${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}）。poe.ninja 受 Cloudflare 人机校验防护，无法直接抓取网页；请在浏览器中打开该页面，点击「Copy PoB code」复制 PoB 分享码后直接粘贴导入。`,
          `Detected a poe.ninja character webpage (${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}). poe.ninja is protected behind Cloudflare verification and cannot be fetched directly; open the page in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB.`,
          `偵測到 poe.ninja 角色詳情頁連結（${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}）。poe.ninja 受 Cloudflare 人機驗證防護，無法直接擷取網頁；請在瀏覽器中開啟該頁面，點擊「Copy PoB code」複製 PoB 分享碼後直接貼上匯入。`,
        ),
      });
      return;
    }
    const code = /^https?:\/\//i.test(raw) ? await fetchRemoteBuildCode(raw, effectiveProxy) : raw;
    if (isCancelled()) return;
    const { build: imported, game: targetGame } = await importBuildInWorker(code);
    if (!comparison && !isCancelled()) {
      await Promise.all([
        ensureOfficialDataLoaded(targetGame, imported.tree.treeVersion || 'latest', { forUrlImport: true }),
        ensureBuildCodecDataLoaded(targetGame),
        ensureSecondaryDataLoaded(targetGame),
      ]);
    }
    return { kind: 'worker' as const, build: imported };
  };

  const handleImportAsComparison = () => handleImport(importInput, undefined, true);

  const handleImport = async (overrideRaw?: string, inheritedOp?: ImportOpGuard, comparison = false) => {
    const raw = normalizeReferenceInput(overrideRaw ?? importInput);
    if (!raw) {
      setInputInvalid(true);
      setMessage({ ok: false, text: t(locale, 'import.pasteCodePlaceholder') });
      if (inheritedOp && mountedRef.current && activeImportOpRef.current === inheritedOp.opId) {
        activeImportOpRef.current = null;
        setLoading(false);
      }
      return;
    }
    const startState = useWebPobStore.getState();
    const guard = inheritedOp ?? importOpController.begin(
      startState.getBuildMutationSeq(),
      startState.buildSessionEpoch,
      () => mountedRef.current,
    );
    const { opId, isCancelled } = guard;
    activeImportOpRef.current = opId;

    setLoading(true);
    setMessage(null);
    setImportNotice(null);
    try {
      const decoded = await decodeImportInputToBuild(raw, guard, comparison);
      if (!decoded || isCancelled()) return;
      const { build: imported } = decoded;
      if (comparison) {
        const skippedPassivesCount = decoded.kind === 'planner' ? decoded.diagnostics.skippedPassives.length : 0;
        const skippedGemsCount = decoded.kind === 'planner' ? decoded.diagnostics.skippedGems.length
          : decoded.kind === 'wegameReference' ? decoded.skippedGemsCount : 0;
        const diagnostics = skippedPassivesCount || skippedGemsCount ? { skippedPassivesCount, skippedGemsCount } : undefined;
        const stillCurrent = () => {
          const state = useWebPobStore.getState();
          return !isCancelled() && state.buildSessionEpoch === guard.expectedSessionEpoch &&
            state.getBuildMutationSeq() === guard.expectedMutationSeq;
        };
        if (!stillCurrent()) return;
        handoffBuildToCompare(imported, imported.name, diagnostics);
        if (!stillCurrent()) return;
        setInputInvalid(false);
        setImportInput('');
        useWebPobStore.getState().setActiveTab('compare');
        return;
      }
      const outcome = await commitGuardedBuildImport(
        (opts) => replaceBuild(imported, opts),
        guard,
        decoded.kind === 'worker' ? {} : {
          autoPickBestSkill: true,
          ...(decoded.kind === 'wegame' && { reconcileCharacterSkills: true }),
        },
      );
      if (outcome === 'cancelled') return;
      setInputInvalid(false);
      if (outcome === 'rejected') {
        setMessage({ ok: false, text: formatImportReplaceRejectedMessage(locale) });
        return;
      }
      if (decoded.kind === 'planner') {
        const { diagnostics } = decoded;
        setImportNotice({ skippedGems: diagnostics.skippedGems, planner: true });
        setMessage({
          ok: true,
          text: formatPoe2BuildPlannerImportStatus(imported.name, diagnostics, locale),
          plannerSummary: { name: imported.name, diagnostics },
        });
      } else if (decoded.kind === 'wegame') {
        setImportNotice({ skippedGems: decoded.skippedGems, planner: false });
        setMessage({
          ok: true,
          text:
            uiText(locale, `已导入 WeGame 国服角色：${imported.name}（${imported.tree.allocatedNodeIds.length} 天赋点 / ${Object.keys(imported.equipped).length} 件装备 / ${imported.skills.length} 组技能）`, `Imported WeGame PoE 2 build: ${imported.name} (${imported.tree.allocatedNodeIds.length} passives / ${Object.keys(imported.equipped).length} items / ${imported.skills.length} skill groups)`, `已匯入 WeGame 國服角色：${imported.name}（${imported.tree.allocatedNodeIds.length} 點天賦 / ${Object.keys(imported.equipped).length} 件裝備 / ${imported.skills.length} 組技能）`),
        });
      } else if (decoded.kind === 'maxroll') {
        setMessage({
          ok: true,
          text: uiText(
            locale,
            `已导入 Maxroll PoE 2 Planner：${imported.name}（${imported.tree.allocatedNodeIds.length} 天赋点 / ${Object.keys(imported.equipped).length} 件装备 / ${imported.skills.length} 组技能）`,
            `Imported Maxroll PoE 2 Planner: ${imported.name} (${imported.tree.allocatedNodeIds.length} passives / ${Object.keys(imported.equipped).length} items / ${imported.skills.length} skill groups)`,
            `已匯入 Maxroll PoE 2 Planner：${imported.name}（${imported.tree.allocatedNodeIds.length} 點天賦 / ${Object.keys(imported.equipped).length} 件裝備 / ${imported.skills.length} 組技能）`,
          ),
        });
      } else {
        setMessage({ ok: true, text: `${t(locale, 'import.success')} (${imported.name})` });
      }
      setImportInput('');
    } catch (err) {
      if (isCancelled()) return;
      setInputInvalid(true);
      setMessage({
        ok: false,
        text: `${t(locale, 'import.error')} ${formatRemoteImportError(err, locale)}`,
      });
    } finally {
      if (mountedRef.current && activeImportOpRef.current === opId) {
        activeImportOpRef.current = null;
        setLoading(false);
      }
    }
  };

  const handlePasteImport = async () => {
    const startState = useWebPobStore.getState();
    const guard = importOpController.begin(
      startState.getBuildMutationSeq(),
      startState.buildSessionEpoch,
      () => mountedRef.current,
    );
    const { opId, isCancelled } = guard;
    activeImportOpRef.current = opId;

    setLoading(true);
    setMessage(null);
    let pastedText: string;
    try {
      pastedText = await navigator.clipboard.readText();
    } catch {
      if (isCancelled()) return;
      activeImportOpRef.current = null;
      setLoading(false);
      if (!importInput.trim()) setInputInvalid(true);
      setMessage({
        ok: false,
        text: uiText(locale, '无法读取剪贴板，请手动粘贴后导入。', 'Clipboard access blocked. Paste the text manually, then import.', '無法讀取剪貼簿，請手動貼上後匯入。'),
      });
      return;
    }
    if (isCancelled()) return;
    if (!normalizeBuildImportInput(pastedText)) {
      activeImportOpRef.current = null;
      setLoading(false);
      if (!importInput.trim()) setInputInvalid(true);
      setMessage({
        ok: false,
        text: uiText(locale, '剪贴板为空，请先复制分享码或链接。', 'Clipboard is empty. Copy a share code or link first.', '剪貼簿是空的，請先複製分享碼或連結。'),
      });
      return;
    }
    setImportInput(pastedText);
    setInputInvalid(false);
    await handleImport(pastedText, guard);
  };

  const installCharacterBuild = async ({ build: imported, skippedGems }: ReturnType<typeof parseCharacterJsonToBuildWithDiagnostics>): Promise<boolean> => {
    const applied = await replaceBuild(imported, {
      autoPickBestSkill: true,
      reconcileCharacterSkills: true,
      isCancelled: () => !mountedRef.current,
    });
    if (!mountedRef.current) return false;
    if (!applied) {
      setCharMsg({ ok: false, text: formatImportReplaceRejectedMessage(locale) });
      return false;
    }
    setCharSkippedGems(skippedGems);
    const passives = imported.tree.allocatedNodeIds.length;
    const items = Object.keys(imported.equipped).length;
    setCharMsg({
      ok: true,
      text: uiText(
        locale,
        `已导入角色 ${imported.name}（${passives} 点天赋 / ${items} 件装备）`,
        `Imported ${imported.name} (${passives} passives, ${items} items)`,
        `已匯入角色 ${imported.name}（${passives} 點天賦 / ${items} 件裝備）`,
      ),
    });
    return true;
  };

  const handleCharacterFetch = async () => {
    invalidatePendingImport();
    setCharLoading(true);
    setCharMsg(null);
    setCharSkippedGems([]);
    try {
      const effectiveProxy = corsProxyUrl.trim() || `${window.location.origin}/api/proxy`;
      await Promise.all([
        ensureOfficialDataLoaded(build.game, 'latest'),
        ensureBuildCodecDataLoaded(build.game),
        ensureSecondaryDataLoaded(build.game),
      ]);
      const imported = await fetchCharacterProfileBuildWithDiagnostics({
        realm,
        accountName,
        characterName,
        game: build.game,
        corsProxyBase: effectiveProxy,
      });
      await installCharacterBuild(imported);
    } catch (err) {
      if (err instanceof CharacterImportError) {
        const { text, openZeroProxy } = formatCharacterImportError(err, locale, build.game);
        if (openZeroProxy) setJsonImportOpen(true);
        setCharMsg({ ok: false, text });
      } else {
        setCharMsg({
          ok: false,
          text: uiText(locale, '角色拉取失败，请稍后重试。', 'Character fetch failed. Try again later.', '角色擷取失敗，請稍後重試。'),
        });
      }
    } finally {
      setCharLoading(false);
    }
  };

  const handleCharacterJsonImport = async () => {
    invalidatePendingImport();
    setCharMsg(null);
    setCharSkippedGems([]);
    setCharLoading(true);
    try {
      await Promise.all([
        ensureOfficialDataLoaded(build.game, 'latest'),
        ensureBuildCodecDataLoaded(build.game),
        ensureSecondaryDataLoaded(build.game),
      ]);
      const imported = parseCharacterJsonToBuildWithDiagnostics(isPoe2
        ? { game: 'poe2', itemsJson: poe2JsonInput.trim() }
        : {
            game: 'poe1',
            characterName: characterName.trim() || undefined,
            passivesJson: passivesJsonInput.trim() || undefined,
            itemsJson: itemsJsonInput.trim() || undefined,
          });
      const applied = await installCharacterBuild(imported);
      if (!applied) return;
      if (isPoe2) {
        setPoe2JsonInput('');
      } else {
        setPassivesJsonInput('');
        setItemsJsonInput('');
      }
    } catch {
      setCharMsg({
        ok: false,
        text: uiText(
          locale,
          '角色 JSON 导入失败。请确认已粘贴完整的角色 JSON。',
          'Character JSON import failed. Check that you pasted the complete character JSON.',
          '角色 JSON 匯入失敗。請確認已貼上完整的角色 JSON。',
        ),
      });
    } finally {
      setCharLoading(false);
    }
  };

  return (
    <div className="experience-page max-w-5xl space-y-5">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <h2 className="text-lg font-semibold text-[var(--lit)]">{t(locale, 'import.title')}</h2>
        <button type="button" data-testid="import-tab-open-library-btn" onClick={() => openBuildLibraryModal('saved')}
          className="experience-button text-xs">
          {uiText(locale, '本地 BD 库', 'Local Build Library', '本地 BD 庫')} ({savedBuildCount})
        </button>
      </div>

      {/* Import Code / URL */}
      <div className="pob-panel pob-import-source p-4 space-y-3 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="build-import-title" className="text-sm font-bold text-[var(--lit)] flex items-center gap-1.5">
            <Download className="w-4 h-4 text-[var(--pob-gold)] shrink-0" />
            {uiText(locale, '导入 PoB 分享码 / poe.ninja / 链接', 'Import PoB Code / poe.ninja / Link', '匯入 PoB 分享碼 / poe.ninja / 連結')}
          </h3>
          <span className="text-[11px] text-[var(--muted)]">
            {uiText(locale, '支持', 'Supports', '支援')} PoE 1 / PoE 2 · PoB XML · .build
          </span>
        </div>
        <div data-testid="poe-ninja-import-guide" className="border-l-2 border-[#6d5b41] pl-3 py-0.5 text-xs leading-relaxed text-[#adb7c9]">
          <h4 className="font-semibold text-[#e2e5ed]">
            {uiText(locale, '从 poe.ninja 导入 BD', 'Import a build from poe.ninja', '從 poe.ninja 匯入 BD')}
          </h4>
          <ol className="mt-1 list-decimal ps-4 space-y-0.5 marker:text-[#cfb083]">
            <li>{uiText(
              locale,
              '打开 poe.ninja（PoE 2 / PoE 1）任意角色 BD 页面。',
              'Open any PoE 2 or PoE 1 character build on poe.ninja.',
              '開啟 poe.ninja（PoE 2 / PoE 1）任一角色 BD 頁面。',
            )}</li>
            <li>
              {uiText(locale, '点击页面中的「', 'Click ', '點擊頁面中的「')}
              <strong className="text-[#e2e5ed]">Copy PoB code</strong>
              {uiText(
                locale,
                '」按钮，或复制 poe.ninja/poe2/pob/...、pobb.in/... 链接。',
                ' on the page, or copy a poe.ninja/poe2/pob/... or pobb.in/... link.',
                '」按鈕，或複製 poe.ninja/poe2/pob/...、pobb.in/... 連結。',
              )}
            </li>
            <li>{uiText(
              locale,
              '粘贴到下方输入框，或点「粘贴并导入」。WebPoB 会自动识别 PoE 2 / PoE 1 与天赋树版本。',
              'Paste below or click “Paste & Import”. WebPoB detects the game and passive tree version automatically.',
              '貼到下方輸入框，或點「貼上並匯入」。WebPoB 會自動辨識 PoE 2 / PoE 1 與天賦樹版本。',
            )}</li>
          </ol>
        </div>
        <textarea
          rows={5}
          ref={importTextareaRef}
          data-testid="main-build-import-input"
          aria-labelledby="build-import-title"
          aria-invalid={inputInvalid ? true : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          spellCheck={false}
          disabled={importBusy}
          value={importInput}
          onChange={(e) => { setImportInput(e.target.value); setInputInvalid(false); setMessage(null); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleImport();
            }
          }}
          placeholder={t(locale, 'import.pasteCodePlaceholder')}
          className="pob-input pob-import-textarea block w-full"
        />
        {importBadge && (
          <span
            role="status"
            data-testid="import-input-kind-badge"
            className={`inline-block max-w-full rounded-xl border px-2 py-0.5 text-[11px] ${badgeStyles[importBadge.tone]}`}
          >
            {importBadge.text}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importBusy || !importInput.trim()}
            onClick={() => void handleImport()}
            className="pob-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs cursor-pointer"
          >
            {loading && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
            {t(locale, 'import.importBtn')}
          </button>
          <button
            type="button"
            data-testid="import-paste-clipboard-btn"
            disabled={importBusy}
            onClick={() => void handlePasteImport()}
            className="experience-button font-semibold"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-sky-300" />
            {uiText(locale, '粘贴并导入', 'Paste & Import', '貼上並匯入')}
          </button>
          <button
            type="button"
            data-testid="import-as-compare-btn"
            disabled={importBusy || !importInput.trim()}
            onClick={() => void handleImportAsComparison()}
            className="experience-button font-semibold"
          >
            {uiText(locale, '作为对比导入', 'Import as Comparison', '作為對比匯入')}
          </button>
          <kbd className="hidden sm:inline text-[11px] text-zinc-400">Ctrl/Cmd+Enter</kbd>
          <button
            type="button"
            data-testid="import-proxy-toggle"
            aria-expanded={proxyOpen}
            onClick={() => setProxyOpen((open) => !open)}
            className="inline-flex items-center gap-1 py-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer sm:ms-auto"
          >
            {proxyOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            {uiText(locale, '高级：自定义 CORS 代理', 'Advanced: Custom CORS proxy', '進階：自訂 CORS 代理')}
          </button>
        </div>
        {proxyOpen && (
          <label className="flex flex-col gap-1.5 text-[11px] text-zinc-400">
            {t(locale, 'import.proxyUrl')}
            <input
              type="text"
              value={corsProxyUrl}
              onChange={(e) => setCorsProxyUrl(e.target.value)}
              placeholder="https://your-worker.workers.dev"
              className="pob-input px-2.5 py-1.5 text-xs w-full min-w-0"
            />
          </label>
        )}
        {message && (
          <div role={message.ok ? 'status' : 'alert'} className={`text-xs break-words [overflow-wrap:anywhere] ${message.ok ? 'text-emerald-400' : 'text-[#ff8c91]'}`}>
            {message.plannerSummary
              ? formatPoe2BuildPlannerImportStatus(message.plannerSummary.name, message.plannerSummary.diagnostics, locale)
              : message.text}
          </div>
        )}
        {message?.ok && importNotice && <SkippedGemsNotice game="poe2" {...importNotice} locale={locale} testId="import-skipped-gems" />}
      </div>

      {/* Export Share Code */}
      <div className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
            <Upload className="w-4 h-4" />
            {t(locale, 'import.shareCode')}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyExport('url')}
              className="flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/40 cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Link2 className="w-3.5 h-3.5" />}
              {copiedLink
                ? t(locale, 'import.copied')
                : uiText(locale, '复制直达链接', 'Copy Share URL')}
            </button>
            <button
              type="button"
              onClick={() => void copyExport('code')}
              className="flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t(locale, 'import.copied') : t(locale, 'import.copy')}
            </button>
          </div>
        </div>
        {manualCopy !== 'xml' && copyFallback}
        <textarea
          readOnly
          rows={3}
          value={shareCode}
          onFocus={(e) => e.currentTarget.select()}
          className="pob-input w-full p-3 text-xs font-mono break-all"
        />
      </div>

      {/* PoE 2 In-Game Build Planner (.build) */}
      {isPoe2 && (
        <fieldset disabled={importBusy} className="min-w-0">
          <Poe2BuildPlannerPanel
            locale={locale}
            build={build}
            shareUrl={shareUrl}
            onImportBuild={handlePoe2BuildPlannerImport}
            onUpdatePlannerMeta={updatePoe2PlannerMeta}
            onSetPlannerSlotNote={setPoe2PlannerSlotNote}
            ensurePoe2DataReady={ensurePoe2DataReady}
          />
        </fieldset>
      )}

      {/* Character Profile Importer (GGG International & Tencent CN + Zero-Proxy JSON) */}
      <div data-testid="character-import-panel" className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
            <Globe className="w-4 h-4 shrink-0" />
            {uiText(locale, '官方角色导入', 'Import Character Profile', '官方角色匯入')}
          </h3>
          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <button
              type="button"
              aria-pressed={realm === 'pc'}
              onClick={() => { setRealm('pc'); setCharMsg(null); }}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                realm === 'pc'
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                  : 'bg-[#121623] border-[#252c40] text-zinc-400'
              }`}
            >
              {uiText(locale, '国际服 (GGG)', 'International (GGG)', '國際服 (GGG)')}
            </button>
            <button
              type="button"
              aria-pressed={realm === 'tencent'}
              onClick={() => { setRealm('tencent'); setCharMsg(null); }}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                realm === 'tencent'
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                  : 'bg-[#121623] border-[#252c40] text-zinc-400'
              }`}
            >
              {uiText(locale, '国服 (腾讯)', 'Tencent CN', '國服 (騰訊)')}
            </button>
          </div>
        </div>

        {isPoe2 && (
          <div className={`space-y-2 rounded border px-3 py-2 text-xs leading-relaxed ${realm === 'pc'
            ? 'bg-sky-500/10 border-sky-500/30 text-sky-100'
            : 'bg-amber-500/10 border-amber-500/30 text-amber-100'}`}>
            {realm === 'pc' ? (
              <>
                <p>{poe2Guidance.explanation}</p>
                <ol className="list-decimal space-y-1 ps-5">
                  {poe2Guidance.options.map((option) => <li key={option}>{option}</li>)}
                </ol>
              </>
            ) : (
              <p>{uiText(
                locale,
                '请将 WeGame 降临助手生成的 PoE 2 国服角色分享链接粘贴到上方输入框，即可导入角色。',
                'Paste the PoE 2 Tencent CN character share link from WeGame PoE 2 Helper in the main import box above.',
                '請將 WeGame 降臨助手產生的 PoE 2 國服角色分享連結貼到上方輸入框，即可匯入角色。',
              )}</p>
            )}
            <button
              type="button"
              onClick={focusImportTextarea}
              className="cursor-pointer rounded border border-current px-2.5 py-1 text-[11px] font-semibold hover:bg-white/10"
            >
              {uiText(locale, '前往上方粘贴 PoB 码 / 分享链接', 'Go to PoB code / share link import', '前往上方貼上 PoB 碼 / 分享連結')}
            </button>
          </div>
        )}
        {!isPoe2 && realm === 'tencent' && (
          <div className="rounded bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-100/90 leading-relaxed">
            {uiText(
              locale,
              '腾讯国服官网（poe.game.qq.com）即使角色档案公开，也需要登录 QQ 才能读取数据。请在浏览器登录官网后使用下方「免代理直连」，或在上方粘贴桌面版 PoB 分享码。',
              'Tencent CN (poe.game.qq.com) requires QQ sign-in even for public profiles. Sign in on the official site and use Zero-Proxy Mode below, or paste a desktop PoB code above.',
              '騰訊國服官網（poe.game.qq.com）即使角色檔案公開，也需要登入 QQ 才能讀取資料。請在瀏覽器登入官網後使用下方「免代理直連」，或在上方貼上桌面版 PoB 分享碼。',
            )}
          </div>
        )}

        {!isPoe2 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              data-testid="character-import-account"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder={uiText(locale, '账号名 (如 Player#1234)', 'Account Name (e.g. Player#1234)', '帳號 (如 Player#1234)')}
              className="pob-input min-w-0 rounded px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              data-testid="character-import-name"
              value={characterName}
              onChange={(e) => setCharacterName(e.target.value)}
              placeholder={uiText(locale, '角色名', 'Character Name', '角色名稱')}
              className="pob-input min-w-0 rounded px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              data-testid="character-import-fetch"
              disabled={importBusy || !accountName.trim() || !characterName.trim()}
              onClick={handleCharacterFetch}
              className="px-3 py-1.5 rounded text-xs font-semibold bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/50 cursor-pointer disabled:opacity-50"
            >
              {charLoading ? '...' : uiText(locale, '在线拉取角色', 'Fetch Character', '線上擷取角色')}
            </button>
          </div>
        )}

        <details
          open={jsonImportOpen}
          onToggle={(e) => setJsonImportOpen(e.currentTarget.open)}
          data-testid="character-import-json"
          className="rounded bg-[#0b0e15] border border-[#22283a] p-3 space-y-2"
        >
          <summary className="text-[11px] font-semibold text-zinc-300 cursor-pointer">
            {isPoe2
              ? uiText(locale, '免代理直连：导入 PoE 2 OAuth 角色 JSON', 'Zero-Proxy Mode: Import PoE 2 OAuth Character JSON', '免代理直連：匯入 PoE 2 OAuth 角色 JSON')
              : uiText(locale, '免代理直连：粘贴官网 get-passive-skills / get-items JSON 导入', 'Zero-Proxy Mode: Paste get-passive-skills / get-items JSON directly', '免代理直連：貼上官網 get-passive-skills / get-items JSON 匯入')}
          </summary>
          {directJsonUrls && (
            <div className="pt-2 space-y-1.5">
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                {uiText(
                  locale,
                  '先在浏览器登录官网，点开下面两个链接，把网页里的文字全选复制并分别粘贴到下方两个框即可：',
                  'Log in to the official site in your browser, open both links below, then copy-paste each page JSON into the matching box:',
                  '先在瀏覽器登入官網，開啟下方兩個連結，將各頁的 JSON 複製並貼到對應的輸入框：',
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  href={directJsonUrls.passivesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded text-[11px] font-medium bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/40"
                >
                  {uiText(locale, '1. 打开天赋数据 ↗', '1. Open Passives JSON ↗', '1. 開啟天賦資料 ↗')}
                </a>
                <a
                  href={directJsonUrls.itemsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded text-[11px] font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/40"
                >
                  {uiText(locale, '2. 打开装备数据 ↗', '2. Open Items JSON ↗', '2. 開啟裝備資料 ↗')}
                </a>
              </div>
            </div>
          )}
          {isPoe2 ? (
            <label className="block space-y-1 pt-2 text-[11px] text-zinc-400">
              <span>{uiText(
                locale,
                '粘贴桌面版 PoB 2 的 poe_api_response.json，或 api.pathofexile.com/character/poe2/<name> 的 OAuth 角色 JSON 响应。',
                'Paste desktop PoB 2’s poe_api_response.json or the OAuth character JSON response from api.pathofexile.com/character/poe2/<name>.',
                '貼上桌面版 PoB 2 的 poe_api_response.json，或 api.pathofexile.com/character/poe2/<name> 的 OAuth 角色 JSON 回應。',
              )}</span>
              <textarea
                rows={4}
                value={poe2JsonInput}
                onChange={(e) => setPoe2JsonInput(e.target.value)}
                placeholder="poe_api_response.json"
                className="pob-input block w-full rounded p-2 font-mono"
              />
            </label>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2">
              <textarea
                rows={3}
                value={passivesJsonInput}
                onChange={(e) => setPassivesJsonInput(e.target.value)}
                placeholder='{"hashes":[54447,57264,...]} (get-passive-skills JSON)'
                className="pob-input min-w-0 rounded p-2 text-[11px] font-mono"
              />
              <textarea
                rows={3}
                value={itemsJsonInput}
                onChange={(e) => setItemsJsonInput(e.target.value)}
                placeholder='{"character":{"name":"...","class":"Elementalist","level":95},"items":[...]} (get-items JSON)'
                className="pob-input min-w-0 rounded p-2 text-[11px] font-mono"
              />
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={importBusy || (isPoe2
                ? !poe2JsonInput.trim()
                : !passivesJsonInput.trim() && !itemsJsonInput.trim())}
              onClick={handleCharacterJsonImport}
              className="px-3 py-1 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 cursor-pointer disabled:opacity-50"
            >
              {uiText(locale, '解析 JSON 并导入角色', 'Parse & Import Character JSON', '解析 JSON 並匯入角色')}
            </button>
          </div>
        </details>

        {charMsg && (
          <div role={charMsg.ok ? 'status' : 'alert'} className={`text-xs ${charMsg.ok ? 'text-emerald-400' : 'text-[#ff8c91]'}`}>
            {charMsg.text}
          </div>
        )}
        {charMsg?.ok && <SkippedGemsNotice game={build.game} skippedGems={charSkippedGems} locale={locale} testId="char-import-skipped-gems" />}
      </div>

      {/* Curated Build Presets Gallery */}
      <div className="pob-panel rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
            <LibraryBig className="w-4 h-4" />
            {uiText(locale, '经典构筑模板库（一键加载）', 'Curated Build Presets')}
            <span className="text-[10px] font-mono font-normal text-zinc-500">
              ({visiblePresets.length}/{CURATED_PRESETS.length})
            </span>
          </h3>
          <div className="flex items-center gap-1 text-[11px]">
            {([
              ['all', uiText(locale, '全部', 'All')],
              ['poe1', 'PoE 1'],
              ['poe2', 'PoE 2'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPresetFilter(key)}
                className={`px-2.5 py-0.5 rounded-full border cursor-pointer transition ${
                  presetFilter === key
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-[#121623] border-[#252c40] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {visiblePresets.map((preset) => {
            const isPoe2 = preset.game === 'poe2';
            const loadingThis = loadingPresetId === preset.id;
            const status = presetStatus?.presetId === preset.id ? presetStatus : null;
            return (
              <div
                key={preset.id}
                className={`rounded-md border bg-[#0f131e] p-3 space-y-2 transition ${
                  status?.ok
                    ? 'border-emerald-500/50'
                    : isPoe2
                      ? 'border-sky-500/30 hover:border-sky-400/60'
                      : 'border-amber-500/30 hover:border-amber-400/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase border ${
                          isPoe2
                            ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        }`}
                      >
                        {preset.versionLabel}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-zinc-100 mt-1 truncate">
                      {uiText(locale, preset.titleZh, preset.titleEn, preset.titleZhTw)}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {uiText(locale, preset.roleZh, preset.roleEn, preset.roleZhTw)}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`import-preset-${preset.id}`}
                    disabled={importBusy}
                    onClick={() => void handleLoadPreset(preset)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold border shrink-0 cursor-pointer transition disabled:opacity-50 ${
                      isPoe2
                        ? 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border-sky-500/50'
                        : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/50'
                    }`}
                  >
                    {loadingThis ? (
                      <LoaderCircle className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    {loadingThis
                      ? uiText(locale, '加载中', 'Loading')
                      : uiText(locale, '加载模板', 'Load')}
                  </button>
                </div>

                <div className="flex flex-wrap gap-1">
                  {(locale === 'en'
                    ? preset.tagsEn
                    : locale === 'zh-TW'
                      ? preset.tagsZhTw
                      : preset.tagsZh
                  ).map((tag) => (
                    <span
                      key={tag}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-[#161c2b] border border-[#2a3147] text-zinc-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {status && (
                  <div
                    className={`flex items-start gap-1 text-[11px] ${
                      status.ok ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {status.ok ? (
                      <BadgeCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    )}
                    <span>{status.text}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="text-[10px] text-zinc-500">
          {uiText(
            locale,
            '每个模板都经过官方 PoE 1 3.30 / PoE 2 1.0 数据校验，加载后可直接在天赋树、技能与装备页继续微调。',
            'Every preset is validated against official PoE 1 3.30 / PoE 2 1.0 data; refine it further on the Tree, Skills and Items tabs after loading.',
            '每個範本都經過官方 PoE 1 3.30 / PoE 2 1.0 資料校驗，載入後可直接在天賦樹、技能與裝備頁繼續微調。',
          )}
        </div>
      </div>

      {/* Quick Sample Builds */}
      <div className="pob-panel rounded-lg p-4 space-y-2.5">
        <h3 className="text-xs font-bold text-amber-300">{t(locale, 'import.sampleBuilds')}</h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={importBusy}
            onClick={() => void handleLoadSample('poe1')}
            className="px-3 py-1.5 rounded text-xs bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border border-amber-500/40 cursor-pointer"
          >
            {uiText(locale, 'PoE 1 — 女巫元素使电弧', 'PoE 1 — Elementalist Arc', 'PoE 1 — 女巫元素使電弧')}
          </button>
          <button
            type="button"
            disabled={importBusy}
            onClick={() => void handleLoadSample('poe2')}
            className="px-3 py-1.5 rounded text-xs bg-sky-600/20 hover:bg-sky-600/30 text-sky-200 border border-sky-500/40 cursor-pointer"
          >
            {uiText(locale, 'PoE 2 — 风暴编织者大法师电球', 'PoE 2 — Stormweaver Archmage Spark', 'PoE 2 — 風暴編織者大法師電球')}
          </button>
        </div>
      </div>

      {/* Raw PoB XML Inspector */}
      <div className="pob-panel rounded-lg p-4 space-y-2.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setXmlOpen((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-bold text-zinc-200 cursor-pointer"
          >
            {xmlOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <FileCode2 className="w-4 h-4 text-sky-300" />
            {uiText(locale, '查看 / 复制 PoB XML 源码', 'Inspect Raw PoB XML')}
          </button>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-400">
            <span>{uiText(locale, `${xmlLineCount} 行`, `${xmlLineCount} lines`)}</span>
            <span className="text-zinc-600">·</span>
            <span>
              {(xmlByteSize / 1024).toFixed(2)} KB ({xmlByteSize.toLocaleString()} B)
            </span>
            <button
              type="button"
              onClick={() => void copyExport('xml')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-sans font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
            >
              {xmlCopied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
              {xmlCopied
                ? uiText(locale, '已复制', 'Copied')
                : uiText(locale, '复制 XML', 'Copy XML')}
            </button>
          </div>
        </div>
        {manualCopy === 'xml' && copyFallback}
        {xmlOpen && (
          <pre className="p-3 rounded bg-[#0a0c12] border border-[#222838] text-[11px] font-mono text-zinc-400 overflow-auto max-h-96 leading-relaxed">
            {xmlPreview}
          </pre>
        )}
      </div>
    </div>
  );
}
