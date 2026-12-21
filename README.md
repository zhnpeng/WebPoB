<div align="center">

# WebPoB

**Open-source Path of Building viewer and planner in the browser for Path of Exile 1 and Path of Exile 2.**

[简体中文](./README.zh-CN.md) · **English** · [Live app](https://webpob.pages.dev/?lang=en) · [Apache-2.0 License](./LICENSE)

</div>

<p align="center">
  <img src="./docs/images/webpob-poe2-en.jpg" alt="WebPoB PoE 2 passive tree and calculation sidebar" width="100%" />
</p>

## View and share builds

WebPoB runs calculations and stores your build library in your browser. You can inspect passive trees, equipment, skills, configurations and calculation breakdowns without installing a desktop client. Public provider imports use a restricted edge proxy; they need network access.

Import a PoB export code or XML, or a supported share URL such as `pobb.in`, `poe.ninja`, Pastebin or a public WeGame PoE 2 Helper share. Direct links support an explicit UI language:

```text
https://webpob.pages.dev/?lang=en&import=https://pobb.in/YOUR_BUILD_ID
https://webpob.pages.dev/?lang=zh-CN&import=https://poe.ninja/poe2/pob/YOUR_ID
https://webpob.pages.dev/?lang=zh-CN&import=https://www.wegame.com.cn/helper/poe2/#/share/YOUR_SHARE_CODE
```

PoE 1 international public profiles support direct fetch where available. Tencent PoE 1 may require opening the official JSON endpoints while logged in, then pasting those responses through Zero-Proxy import; the proxy does not forward browser credentials. PoE 2 international character access uses OAuth: the UI provides export/JSON guidance rather than presenting the legacy PoE 1 character endpoints as a PoE 2 API.

WeGame and public character exports do not expose every persistent skill's in-game enabled state. Imported socketed persistent skills default to enabled; if PoE 2 unreserved Spirit is negative, review the enabled skills and turn off unused buffs.

## Implemented capabilities

| Area | Current behavior |
| --- | --- |
| Games and languages | PoE 1 and PoE 2 use shared contracts with isolated game mechanics. English and Simplified Chinese UI/data localization are supported, with Traditional Chinese overlays where available and `?lang=` overrides. |
| Passive trees | Canvas pan/zoom and touch controls, path allocation, ascendancy trees, multiple tree specs and spec diffs, jewel tooling, PoE 1 cluster graphs and PoE 2 weapon-set passives. |
| Versioned data | The [manifest](./apps/web/public/data/manifest.json) selects current and historical trees. Imports request their build's tree version; historical entries must remain available for old shares. |
| Build editing | Equipment and skill sets, bilingual pasted items, configuration controls, item comparison, rare/weighted trade search helpers, and game-specific jewel workshops. Trade helpers support international and Tencent realms, including Tencent PoE 2. |
| Calculation | Pure TypeScript offence/defence and source breakdowns, asynchronous calculation and candidate evaluation in Web Workers, and optional modifier scan coverage. Coverage reports recognition, not proof that every effect was numerically applied. |
| Local state | IndexedDB build library and JSON backup/restore, URL hash sharing, undo/redo, and Service Worker caching of previously fetched app/data assets. A first load and uncached imports/assets require network access. |

The [architecture guide](./docs/ARCHITECTURE.md) describes transport, data loading, worker boundaries and calculation limits. Overview summarizes the current character, main skill and equipment, with local official gem artwork and links into the shared source inspector. Compare keeps an immutable session reference while you visit Items, Skills, Tree and Configuration; references remain separate from the active build and undo history. Desktop shortcuts retain their original routes, and mobile bottom navigation and More expose the additional workspaces. Calcs displays worker-supplied modifier evidence with explicit scope and pending states. Reference and candidate numbers require matching verified worker game/tree/data contexts and finite results; missing data, fallback trees or active unversioned R2 Timeless assets keep comparison structural-only. Compatible candidate items remain editable and saveable when numeric differences are unavailable.

## Verification and calculation limits

The engine is checked against selected upstream [PathOfBuilding](https://github.com/PathOfBuildingCommunity/PathOfBuilding) and [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) LuaJIT golden snapshots in [fixtures/oracle](./fixtures/oracle). The benchmark definitions live in [scripts/oracle-diff/src/benchmarks.ts](./scripts/oracle-diff/src/benchmarks.ts), and [oracle.test.ts](./packages/calc/src/oracle.test.ts) defines the tested fields and tolerances. Stored snapshots are used in normal tests; regenerating upstream ground truth is a separate operation.

These selected benchmarks and deterministic mechanism tests cover supported scenarios across both games. They do not certify every build, patch, skill interaction or calculation field. Parser recognition percentages are not accuracy percentages, and an unrecognized line is not proof that no dedicated mechanic route handles it. Compare unusual interactions with desktop PoB and include a minimal export when reporting a discrepancy.

The maintained [Ninja E2E runner](./scripts/verify-ninja-e2e.mjs) checks real-build imports and functional workflows on desktop and mobile, including localization, console/page errors and horizontal overflow. Use test output for current suite sizes rather than a hand-maintained total.

## Repository layout

| Path | Responsibility |
| --- | --- |
| `packages/core` | Shared build, item, skill, tree, modifier and calculation types. |
| `packages/data` | Manifest resolution, versioned tree registry and staged game-data loaders. |
| `packages/i18n` | UI dictionaries, locale overlays and stat normalization/localization. |
| `packages/codec` | PoB code/XML, share resolution, pasted items and character imports. |
| `packages/calc` | Modular setup, parsing, offence/defence, breakdowns and game-specific mechanics under `poe1/` and `poe2/`. |
| `apps/web` | React/Vite frontend, asynchronous workers, static assets and Pages Functions. |
| `apps/cors-proxy` | Optional standalone import proxy Worker; the web app's Pages Function remains its own production endpoint. |
| `scripts` | Data sync, upstream Oracle tooling, release CLI and verification tools. |

## Local development

Use Node.js 22+ (the browser E2E runner requires built-in WebSocket/fetch) and the pnpm version declared in `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck
pnpm test
pnpm build
pnpm --filter @webpob/web preview --host 127.0.0.1 --port 4173
# In another terminal, with preview running:
BASE_URL=http://127.0.0.1:4173 pnpm test:e2e:ninja
BASE_URL=http://127.0.0.1:4173 pnpm test:e2e:experience
```

Vite dev **and** preview register `/api/proxy` before SPA fallback, converting Node requests/responses through the production [Pages Function](./apps/web/functions/api/proxy.ts). Missing or forbidden targets return JSON errors. This is a transport adapter, not a separate proxy allowlist. Both modes also serve local version metadata and the optional local Timeless LUT route.

The Timeless browser check uses the committed deterministic LUT cells when a loopback preview returns 404 for the R2 route. It reports this mode explicitly and leaves ordinary browsing unchanged. Set `WEBPOB_TIMELESS_R2_DIR` to a directory of complete shards to exercise local R2 data instead. Remote targets always require real R2 responses and never substitute fixtures.

Game-scoped checks are available as `pnpm test:poe1`, `pnpm test:poe2` and `pnpm test:e2e:ninja -- --game poe1` / `--game poe2`. The required integration gate uses the full unfiltered suite. Upstream data and Oracle maintenance commands include `pnpm sync:data`, `pnpm sync:lua` and `pnpm oracle:diff`; read their tooling before regenerating assets.

## Releases and self-hosting

The frontend is static-first with Cloudflare Pages Functions for restricted imports and other edge services. A static-only host needs equivalent endpoint configuration for network-dependent features. Preserve the Pages Function directory, Service Worker data strategy and response headers.

Follow [AGENTS.md](./AGENTS.md) and the maintainer release process: complete typecheck, tests, build and applicable E2E checks, verify public identity/privacy, deploy to staging, obtain a **READY TO RELEASE** gate (`overallReady: true`), record it and let the maintainer verify staging **before proposing or running a production release**.

Production deployment uses the release CLI, which deploys from `apps/web` so Pages Functions are included:

```bash
pnpm release:deploy -- --bump patch --notes "Concise public release notes" --auto-rollback
```

Review smoke results and generated records in [docs/DEPLOY_LOG.md](./docs/DEPLOY_LOG.md). Use `pnpm release:status`, `pnpm release:smoke` and the documented `pnpm release:rollback` workflow for verification/recovery.

## Contributing and license

See [CONTRIBUTING.md](./CONTRIBUTING.md). Bug reports with a minimal PoB code or share link, translation improvements and PRs are welcome. Review exported builds before publishing personal account/character details.

Licensed under the [Apache License, Version 2.0](./LICENSE) (see [NOTICE](./NOTICE) for required attribution notices, trademark boundaries, upstream MIT attributions, and Grinding Gear Games game-asset disclaimers).

Thanks to the upstream Path of Building projects and the game-data and localization communities.
