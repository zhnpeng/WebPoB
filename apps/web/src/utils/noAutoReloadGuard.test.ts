import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '../..');
const SRC_ROOT = path.join(WEB_ROOT, 'src');
const PUBLIC_ROOT = path.join(WEB_ROOT, 'public');

const ALLOWED_RELOAD_SITES = new Map<string, ReadonlySet<string>>([
  ['src/utils/updateChecker.ts', new Set(['refreshAppPreservingBuild'])],
  ['src/utils/lazyWithRetry.ts', new Set(['forceHardRefreshApp'])],
  ['src/components/ErrorBoundary.tsx', new Set(['handleResetBuild'])],
]);

const MANUAL_RELOAD_HELPERS = new Set(['refreshAppPreservingBuild', 'forceHardRefreshApp']);
const ALLOWED_MANUAL_RELOAD_WRAPPERS = new Set([
  'handleSafeRefresh',
  'handleHardRefresh',
  'handleRefreshNow',
  'handleResetBuild',
]);
const ALLOWED_CLICK_CONTAINERS = new Set(['onClick', ...ALLOWED_MANUAL_RELOAD_WRAPPERS]);
const FORBIDDEN_LIFECYCLE_CALLS = new Set([
  'useEffect',
  'useLayoutEffect',
  'setTimeout',
  'setInterval',
  'addEventListener',
  'requestAnimationFrame',
  'queueMicrotask',
]);
const FORBIDDEN_LIFECYCLE_METHODS = new Set([
  'componentDidMount',
  'componentDidUpdate',
  'componentDidCatch',
]);
const NAVIGATION_LOCATION_PROPS = new Set([
  'href',
  'pathname',
  'search',
  'protocol',
  'host',
  'hostname',
  'port',
  'origin',
  'assign',
  'replace',
]);
const UPDATE_FETCH_ENTRYPOINTS = new Set(['fetchLatestVersionPayload', 'checkNow']);

function collectFiles(dir: string, exts: ReadonlySet<string>): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, exts));
      continue;
    }
    if (!entry.isFile()) continue;
    if (/\.test\.(?:ts|tsx|js|mjs)$/.test(entry.name)) continue;
    if (exts.has(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results.sort();
}

function toRelWebPath(absPath: string): string {
  return path.relative(WEB_ROOT, absPath).split(path.sep).join('/');
}

function parseTextAsSource(relPath: string, text: string): ts.SourceFile {
  const scriptKind = relPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : relPath.endsWith('.ts')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  return ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, true, scriptKind);
}

function getLineCol(sf: ts.SourceFile, node: ts.Node): string {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return `${line + 1}:${character + 1}`;
}

function unwrapParensAndAs(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isNonNullExpression(cur) ||
    ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

function getStaticMemberAccess(
  expr: ts.Expression,
): { target: ts.Expression; prop: string } | null {
  const unwrapped = unwrapParensAndAs(expr);
  if (ts.isPropertyAccessExpression(unwrapped)) {
    return { target: unwrapped.expression, prop: unwrapped.name.text };
  }
  if (ts.isElementAccessExpression(unwrapped) && unwrapped.argumentExpression) {
    const arg = unwrapParensAndAs(unwrapped.argumentExpression);
    if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
      return { target: unwrapped.expression, prop: arg.text };
    }
  }
  return null;
}

function getCalleeName(expr: ts.Expression): string | null {
  const unwrapped = unwrapParensAndAs(expr);
  if (ts.isIdentifier(unwrapped)) return unwrapped.text;
  const member = getStaticMemberAccess(unwrapped);
  return member ? member.prop : null;
}

function isGlobalRoot(expr: ts.Expression): boolean {
  const unwrapped = unwrapParensAndAs(expr);
  return (
    ts.isIdentifier(unwrapped) &&
    (unwrapped.text === 'window' ||
      unwrapped.text === 'globalThis' ||
      unwrapped.text === 'document' ||
      unwrapped.text === 'self')
  );
}

function isLocationExpr(expr: ts.Expression): boolean {
  const unwrapped = unwrapParensAndAs(expr);
  if (ts.isIdentifier(unwrapped) && unwrapped.text === 'location') return true;
  const member = getStaticMemberAccess(unwrapped);
  return Boolean(member && member.prop === 'location' && isGlobalRoot(member.target));
}

function isHistoryExpr(expr: ts.Expression): boolean {
  const unwrapped = unwrapParensAndAs(expr);
  if (ts.isIdentifier(unwrapped) && unwrapped.text === 'history') return true;
  const member = getStaticMemberAccess(unwrapped);
  return Boolean(member && member.prop === 'history' && isGlobalRoot(member.target));
}

function isZeroOrEmptyHistoryGo(call: ts.CallExpression, sf: ts.SourceFile): boolean {
  if (call.arguments.length === 0) return true;
  if (call.arguments.length !== 1) return false;
  const arg = unwrapParensAndAs(call.arguments[0]!);
  if (ts.isNumericLiteral(arg) && Number(arg.text) === 0) return true;
  if (ts.isIdentifier(arg) && arg.text === 'undefined') return true;
  const raw = arg.getText(sf).trim();
  return raw === '0' || raw === '+0' || raw === '-0' || raw === 'void 0';
}

function getEnclosingFunctionName(node: ts.Node): string | null {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isFunctionDeclaration(cur) && cur.name) {
      return cur.name.text;
    }
    if (ts.isMethodDeclaration(cur) && ts.isIdentifier(cur.name)) {
      return cur.name.text;
    }
    if ((ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) && cur.parent) {
      if (ts.isPropertyDeclaration(cur.parent) && ts.isIdentifier(cur.parent.name)) {
        return cur.parent.name.text;
      }
      if (ts.isVariableDeclaration(cur.parent) && ts.isIdentifier(cur.parent.name)) {
        return cur.parent.name.text;
      }
      if (
        ts.isJsxExpression(cur.parent) &&
        cur.parent.parent &&
        ts.isJsxAttribute(cur.parent.parent)
      ) {
        return cur.parent.parent.name.getText();
      }
    }
    cur = cur.parent;
  }
  return null;
}

function isDirectJsxOnClickBinding(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node;
  while (cur && cur.parent) {
    if (ts.isJsxExpression(cur.parent) && cur.parent.parent && ts.isJsxAttribute(cur.parent.parent)) {
      return cur.parent.parent.name.getText() === 'onClick';
    }
    if (
      ts.isPropertyAccessExpression(cur.parent) ||
      ts.isParenthesizedExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isNonNullExpression(cur.parent)
    ) {
      cur = cur.parent;
      continue;
    }
    break;
  }
  return false;
}

function hasForbiddenLifecycleAncestor(node: ts.Node): string | null {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isCallExpression(cur)) {
      const calleeName = getCalleeName(cur.expression);
      if (calleeName && FORBIDDEN_LIFECYCLE_CALLS.has(calleeName)) {
        return calleeName;
      }
      // Catch promise `.then(refreshAppPreservingBuild)` callback references too
      if (calleeName === 'then' || calleeName === 'catch' || calleeName === 'finally') {
        const isDirectArg = cur.arguments.some((arg) => arg === node || arg.getStart() <= node.getStart() && arg.getEnd() >= node.getEnd());
        if (isDirectArg && !getEnclosingFunctionName(cur)) {
          return calleeName;
        }
      }
    }
    if (
      ts.isMethodDeclaration(cur) &&
      ts.isIdentifier(cur.name) &&
      FORBIDDEN_LIFECYCLE_METHODS.has(cur.name.text)
    ) {
      return cur.name.text;
    }
    cur = cur.parent;
  }
  return null;
}

function isDeclarationOrImportExportIdentifier(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (!parent) return false;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isExportSpecifier(parent)
  ) {
    return true;
  }
  if (
    (ts.isFunctionDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isPropertySignature(parent)) &&
    parent.name === id
  ) {
    return true;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === id) {
    return true;
  }
  return false;
}

export function scanSourceForP0Violations(relPath: string, text: string): string[] {
  const violations: string[] = [];
  const sf = parseTextAsSource(relPath, text);

  if (relPath !== 'src/utils/updateChecker.ts' && text.includes('/version.json')) {
    violations.push(`${relPath}: unexpected /version.json reference outside updateChecker.ts`);
  }
  if (text.includes('triggerSingleReloadForStaleAssets')) {
    violations.push(`${relPath}: forbidden legacy auto-reload helper triggerSingleReloadForStaleAssets`);
  }
  if (text.includes('controllerchange')) {
    violations.push(`${relPath}: forbidden Service Worker controllerchange listener`);
  }

  // Pass 1: resolve imported aliases & local wrapper functions that invoke manual reload helpers or update fetch entrypoints
  const localManualReloadHelpers = new Set<string>(MANUAL_RELOAD_HELPERS);
  const localUpdateFetchEntrypoints = new Set<string>(UPDATE_FETCH_ENTRYPOINTS);
  const collectAliases = (node: ts.Node) => {
    if (ts.isImportSpecifier(node)) {
      const importedName = node.propertyName ? node.propertyName.text : node.name.text;
      const localName = node.name.text;
      if (MANUAL_RELOAD_HELPERS.has(importedName)) {
        localManualReloadHelpers.add(localName);
      }
      if (UPDATE_FETCH_ENTRYPOINTS.has(importedName)) {
        localUpdateFetchEntrypoints.add(localName);
      }
    }
    ts.forEachChild(node, collectAliases);
  };
  collectAliases(sf);

  // Collect local functions/variables in this file whose body calls any update fetch entrypoint (e.g. `const handleCheck = () => checkNow();`)
  const localUpdateWrappers = new Set<string>();
  const collectUpdateWrappers = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = getCalleeName(node.expression);
      if (callee && localUpdateFetchEntrypoints.has(callee)) {
        const enclosing = getEnclosingFunctionName(node);
        if (enclosing && enclosing !== 'onClick' && !localUpdateFetchEntrypoints.has(enclosing)) {
          localUpdateWrappers.add(enclosing);
        }
      }
    }
    ts.forEachChild(node, collectUpdateWrappers);
  };
  collectUpdateWrappers(sf);

  const isAssignmentToken = (kind: ts.SyntaxKind): boolean =>
    kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

  const visit = (node: ts.Node) => {
    // 1. Direct or computed location.reload / replace / assign and history.go(0 / empty)
    if (ts.isCallExpression(node)) {
      const member = getStaticMemberAccess(node.expression);
      if (member) {
        const isLocationReloadCall =
          isLocationExpr(member.target) &&
          (member.prop === 'reload' || member.prop === 'replace' || member.prop === 'assign');
        const isHistoryGoZero =
          isHistoryExpr(member.target) &&
          member.prop === 'go' &&
          isZeroOrEmptyHistoryGo(node, sf);

        if (isLocationReloadCall || isHistoryGoZero) {
          const fnName = getEnclosingFunctionName(node) ?? '<top-level>';
          const allowedFns = ALLOWED_RELOAD_SITES.get(relPath);
          if (!allowedFns?.has(fnName)) {
            violations.push(
              `${relPath}:${getLineCol(sf, node)} forbidden reload/navigation in ${fnName}: ${node.getText(sf)}`,
            );
          }
        }
      }
    }

    // 2. Navigation-producing Location assignments — including compound assignments (`+=`, `||=`, etc.)
    if (ts.isBinaryExpression(node) && isAssignmentToken(node.operatorToken.kind)) {
      const lhs = node.left;
      const isDirectLocationAssign = ts.isExpression(lhs) && isLocationExpr(lhs);
      const member = ts.isExpression(lhs) ? getStaticMemberAccess(lhs) : null;
      const isNavLocationPropAssign = Boolean(
        member && isLocationExpr(member.target) && NAVIGATION_LOCATION_PROPS.has(member.prop),
      );
      if (isDirectLocationAssign || isNavLocationPropAssign) {
        const fnName = getEnclosingFunctionName(node) ?? '<top-level>';
        violations.push(
          `${relPath}:${getLineCol(sf, node)} forbidden location assignment in ${fnName}: ${node.getText(sf)}`,
        );
      }
    }

    // 3. Every reference (direct call OR callback reference OR aliased import!) to refreshAppPreservingBuild / forceHardRefreshApp
    //    AND every reference to approved click wrappers (handleSafeRefresh / handleHardRefresh / handleRefreshNow / handleResetBuild)
    if (ts.isIdentifier(node) && !isDeclarationOrImportExportIdentifier(node)) {
      const name = node.text;
      const isMemberProp =
        ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
      const isThisWrapper =
        isMemberProp &&
        ts.isPropertyAccessExpression(node.parent) &&
        node.parent.expression.kind === ts.SyntaxKind.ThisKeyword &&
        ALLOWED_MANUAL_RELOAD_WRAPPERS.has(name);

      if (localManualReloadHelpers.has(name) && !isMemberProp) {
        const forbiddenAncestor = hasForbiddenLifecycleAncestor(node);
        if (forbiddenAncestor) {
          violations.push(
            `${relPath}:${getLineCol(sf, node)} ${name} referenced inside lifecycle/timer "${forbiddenAncestor}"`,
          );
        } else if (!isDirectJsxOnClickBinding(node)) {
          const isDirectCall =
            ts.isCallExpression(node.parent) && node.parent.expression === node;
          const enclosing = getEnclosingFunctionName(node) ?? '<top-level>';
          if (!isDirectCall || !ALLOWED_CLICK_CONTAINERS.has(enclosing)) {
            violations.push(
              `${relPath}:${getLineCol(sf, node)} ${name} must only be called inside allowlisted click handlers or bound directly to onClick (found in "${enclosing}")`,
            );
          }
        }
      }

      if (ALLOWED_MANUAL_RELOAD_WRAPPERS.has(name) && (!isMemberProp || isThisWrapper)) {
        const refNode: ts.Node = isThisWrapper ? node.parent : node;
        const forbiddenAncestor = hasForbiddenLifecycleAncestor(refNode);
        if (forbiddenAncestor) {
          violations.push(
            `${relPath}:${getLineCol(sf, refNode)} manual refresh wrapper "${name}" referenced inside lifecycle/timer "${forbiddenAncestor}"`,
          );
        } else if (!isDirectJsxOnClickBinding(refNode)) {
          const enclosing = getEnclosingFunctionName(refNode) ?? '<top-level>';
          if (enclosing !== 'onClick') {
            violations.push(
              `${relPath}:${getLineCol(sf, refNode)} manual refresh wrapper "${name}" must only be bound to JSX onClick (found in "${enclosing}")`,
            );
          }
        }
      }

      // 4. Cross-module guard: fetchLatestVersionPayload / checkNow (including member `updates.checkNow()` AND local wrappers)
      //    must NEVER be invoked or passed inside effects/timers/listeners
      if (localUpdateFetchEntrypoints.has(name) || localUpdateWrappers.has(name)) {
        const refNode: ts.Node = isMemberProp ? node.parent : node;
        const forbiddenAncestor = hasForbiddenLifecycleAncestor(refNode);
        if (forbiddenAncestor) {
          violations.push(
            `${relPath}:${getLineCol(sf, refNode)} update entrypoint "${name}" referenced inside background lifecycle/timer "${forbiddenAncestor}"`,
          );
        }
      }
    }

    // 5. Strict zero-background-probing rules inside updateChecker.ts
    if (relPath === 'src/utils/updateChecker.ts') {
      if (ts.isCallExpression(node)) {
        const calleeName = getCalleeName(node.expression);
        if (
          calleeName &&
          (calleeName === 'setInterval' ||
            calleeName === 'setTimeout' ||
            calleeName === 'addEventListener' ||
            calleeName === 'removeEventListener')
        ) {
          violations.push(
            `${relPath}:${getLineCol(sf, node)} forbidden background timer/listener "${calleeName}"`,
          );
        }
      }
      if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        (node.text === 'visibilitychange' || node.text === 'online' || node.text === 'focus')
      ) {
        violations.push(`${relPath}:${getLineCol(sf, node)} forbidden background event "${node.text}"`);
      }
      if (ts.isFunctionDeclaration(node) && node.name?.text === 'useAppUpdateChecker') {
        violations.push(`${relPath}:${getLineCol(sf, node)} forbidden passive hook useAppUpdateChecker`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

export function scanSwSourceForP0Violations(relPath: string, text: string): string[] {
  const violations: string[] = [];
  const sf = parseTextAsSource(relPath, text);
  const visitSw = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const member = getStaticMemberAccess(node.expression);
      const callee = getCalleeName(node.expression);
      if (member && (member.prop === 'skipWaiting' || member.prop === 'claim')) {
        violations.push(
          `${relPath}:${getLineCol(sf, node)} forbidden mid-session SW takeover call "${node.expression.getText(sf)}()"`,
        );
      } else if (callee === 'skipWaiting') {
        violations.push(
          `${relPath}:${getLineCol(sf, node)} forbidden mid-session SW takeover call "skipWaiting()"`,
        );
      }
    }
    ts.forEachChild(node, visitSw);
  };
  visitSw(sf);
  return violations;
}

export function scanIndexHtmlForP0Violations(html: string): string[] {
  const violations: string[] = [];
  if (/http-equiv\s*=\s*["']?refresh/i.test(html)) {
    violations.push('index.html: forbidden meta http-equiv="refresh"');
  }
  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let scriptIdx = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    scriptIdx += 1;
    const body = match[1]?.trim();
    if (!body) continue;
    violations.push(...scanSourceForP0Violations(`index.html#script-${scriptIdx}.js`, body));
  }
  return violations;
}

describe('P0 Data-Safety AST Guard: zero silent auto-reload, zero background update polling, zero SW mid-session hijack', () => {
  const srcFiles = collectFiles(SRC_ROOT, new Set(['.ts', '.tsx', '.js', '.mjs']));
  const publicJsFiles = collectFiles(PUBLIC_ROOT, new Set(['.js', '.mjs']));
  const allCodeFiles = [...srcFiles, ...publicJsFiles];

  it('passes all P0 data-safety AST checks across every source, public JS, SW, main.tsx, and index.html file', () => {
    const violations: string[] = [];

    for (const file of allCodeFiles) {
      const rel = toRelWebPath(file);
      const text = fs.readFileSync(file, 'utf8');
      violations.push(...scanSourceForP0Violations(rel, text));
    }

    const swPath = path.join(PUBLIC_ROOT, 'sw.js');
    violations.push(...scanSwSourceForP0Violations('public/sw.js', fs.readFileSync(swPath, 'utf8')));

    // apps/web/src/main.tsx must invoke installVitePreloadErrorHandler() at startup
    const mainPath = path.join(SRC_ROOT, 'main.tsx');
    const mainSf = parseTextAsSource('src/main.tsx', fs.readFileSync(mainPath, 'utf8'));
    let hasInstallPreloadGuard = false;
    const visitMain = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'installVitePreloadErrorHandler'
      ) {
        hasInstallPreloadGuard = true;
      }
      ts.forEachChild(node, visitMain);
    };
    visitMain(mainSf);
    if (!hasInstallPreloadGuard) {
      violations.push('src/main.tsx: must invoke installVitePreloadErrorHandler() at startup');
    }

    const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
    violations.push(...scanIndexHtmlForP0Violations(indexHtml));

    expect(violations).toEqual([]);
  }, 20_000);

  it('rejects bypass mutations (callback refs, wrapper in useEffect, computed bracket access, location writes, history.go(), SW takeover, cross-module probing, inline HTML script)', () => {
    const mustRejectSrc: Array<[string, string, string]> = [
      ['callback ref in useEffect', 'src/App.tsx', 'import { refreshAppPreservingBuild } from "./utils/updateChecker"; useEffect(refreshAppPreservingBuild);'],
      ['callback ref in setTimeout', 'src/App.tsx', 'import { forceHardRefreshApp } from "./utils/lazyWithRetry"; setTimeout(forceHardRefreshApp, 0);'],
      ['approved wrapper called from useEffect', 'src/components/UpdateNotesModal.tsx', 'function handleRefreshNow() { refreshAppPreservingBuild(); } useEffect(handleRefreshNow, []);'],
      ['computed bracket location reload', 'src/App.tsx', 'window.location["reload"]();'],
      ['optional chain location reload', 'src/App.tsx', 'window?.location?.reload();'],
      ['location.pathname navigation write', 'src/App.tsx', 'window.location.pathname = "/";'],
      ['location.search navigation write', 'src/App.tsx', 'window.location.search = "?x=1";'],
      ['empty history.go()', 'src/App.tsx', 'history.go();'],
      ['history.go(0)', 'src/App.tsx', 'window.history.go(0);'],
      ['cross-module fetchLatestVersionPayload in useEffect', 'src/components/TopBar.tsx', 'useEffect(() => { void fetchLatestVersionPayload(); }, []);'],
      ['cross-module checkNow in setInterval', 'src/components/TopBar.tsx', 'setInterval(() => { void checkNow(); }, 60000);'],
      ['aliased import forceHardRefreshApp in useEffect', 'src/App.tsx', 'import { forceHardRefreshApp as refresh } from "./utils/lazyWithRetry"; useEffect(refresh, []);'],
      ['member call updates.checkNow() in useEffect', 'src/components/TopBar.tsx', 'const updates = useAppUpdateStatus(options); useEffect(() => { void updates.checkNow(); }, []);'],
      ['local wrapper calling checkNow in useEffect', 'src/components/TopBar.tsx', 'const handleCheck = () => checkNow(); useEffect(handleCheck, []);'],
      ['compound assignment on location.search', 'src/App.tsx', 'window.location.search += "&x=1";'],
      ['background visibilitychange in updateChecker', 'src/utils/updateChecker.ts', 'document.addEventListener("visibilitychange", () => {});'],
    ];

    for (const [label, relPath, snippet] of mustRejectSrc) {
      const errs = scanSourceForP0Violations(relPath, snippet);
      expect(errs.length, `Expected guard to reject: ${label}`).toBeGreaterThan(0);
    }

    const mustRejectSw: Array<[string, string]> = [
      ['computed self["skipWaiting"]()', 'self.addEventListener("install", () => { self["skipWaiting"](); });'],
      ['computed self.clients["claim"]()', 'self.addEventListener("activate", () => { self.clients["claim"](); });'],
      ['direct skipWaiting()', 'self.addEventListener("install", () => { skipWaiting(); });'],
    ];
    for (const [label, snippet] of mustRejectSw) {
      const errs = scanSwSourceForP0Violations('public/sw.js', snippet);
      expect(errs.length, `Expected SW guard to reject: ${label}`).toBeGreaterThan(0);
    }

    expect(
      scanIndexHtmlForP0Violations('<html><head><script>window.location["reload"]()</script></head></html>').length,
    ).toBeGreaterThan(0);
    expect(
      scanIndexHtmlForP0Violations('<html><head><meta http-equiv="refresh" content="5"></head></html>').length,
    ).toBeGreaterThan(0);
  });
});
