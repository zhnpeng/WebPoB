# PoE 2 1.0 browser regressions

Run the permanent synthetic suite against a built local preview:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @webpob/web exec vite preview --host 127.0.0.1 --port 4191 --strictPort
```

In another terminal:

```sh
BASE_URL=http://127.0.0.1:4191 pnpm test:e2e:poe2-1_0 -- --concurrency 3 --json-out /tmp/webpob-poe2-v1-e2e/browser-results.json
pnpm exec vitest run scripts/poe2/v1-e2e.test.ts
```

The focused command derives its exact selection from the same definitions registered by [the main runner](../../scripts/verify-ninja-e2e.mjs). The existing `--only`, `--game`, concurrency pool, error collection, clipboard mutex, browser-context isolation, and JSON reporting remain in use. New checks also run by default with `pnpm test:e2e:ninja` and `--game poe2`; `--game poe1` excludes them. Individual rows can be selected with the main runner, for example `--only fn-poe2-1_0-warband-zh-tw`.

The suite contains 15 registered rows and 30 viewport executions. Every scenario below has `en`, `zh-cn`, and `zh-tw` ID suffixes and runs at desktop 1440×860 and mobile 390×844. Returned evidence retains nested versions, classes, Warband choices, rendered text, and calculation comparisons.

| ID prefix | Browser assertions |
| --- | --- |
| `fn-poe2-1_0-restore-` | Exact 1.0 and historical 0.5 cold restore, shipped tree request, version selector and persisted version, connected allocations, real tooltip/card for reused node 151, localized 20% Frenzy Charge Duration versus 16% close-range Accuracy, unseeded reload. |
| `fn-poe2-1_0-classes-` | Real Duelist/Knight and Shadow/Assassin/Infiltrator selection; reject 0.5 through both version and saved-spec controls with persisted build, active spec and undo/redo counts unchanged; reload identity; clipboard XML metadata and real reimport; mixed Ranger/Pathfinder 0.5/1.0 per-Spec numeric/internal metadata. |
| `fn-poe2-1_0-warband-` | Master at Arms parent 635 and valid path; all three choices expose exactly their four associated nodes; effect IDs never become shared or weapon-set allocations; allocate real chosen notables and prune obsolete allocations on switch/clear; localized catalog grants and real link action; live linked grant removal on clear; WebPoB variant extension survives XML/reimport and unseeded reload. |
| `fn-poe2-1_0-skills-` | Real imported Sword Slash and equipped Kopis, exact main gem identity and level, localized title/tags/description/details, positive real Worker hit DPS, level 1→2 hit-DPS ratio 1.10 within 0.2 percentage points with unchanged speed/crit/hit chance. This rejects the explicit 100% multiplier falling back to the level-20 312% value. |
| `fn-poe2-1_0-namespaces-` | Conduit skill `poe2_conduit` versus keystone 33979 through actual gem detail and tree tooltip/card; imported ring modifiers render the distinct skill-level and keystone-radius translations. No trap DPS assertion. |

[Fixture builders](../../scripts/poe2/v1-fixtures.mjs) contain only synthetic public builds and compressed PoB XML. All non-restore scenarios use supported `#pob=` imports; only cold-restore scenarios initialize storage, and their initialization script is removed before reloading. Fresh documents are required for reimport because the app consumes the hash on mount. Persistence reloads first remove the hash so the original fixture cannot overwrite the user's edits. Tests read public runtime getters and persisted output for observations; actions use CDP pointer/keyboard input. Canvas camera positioning uses the existing metrics helper, while node inspection and allocation use actual pointer input.

The new rows require no live community or WeGame service. Existing live tests and fixtures remain registered unchanged. Shipped real data and the real calculation/import Workers remain active. Every row collects uncaught/console errors and checks relevant open surfaces for text leaks and horizontal overflow.

Native selections record the browser's trusted change event for the exact requested option; dropped input cannot count as a successful action. Each rejected historical request starts in a fresh document without a prior alert, requires a new localized rejection, and observes unchanged build/spec/history across ready animation frames before navigating away. Deterministic counterexamples cover stale alerts, missing/wrong input, a delayed invalid commit and a calculation that never settles.

Warband grants are available in the current catalog and intentionally carry `DealNoDamage`; they are verified as localized, linkable skills without a positive-DPS claim. Their selection is a WebPoB XML extension; this suite makes no native desktop Warband compatibility claim. The app intentionally treats XML-imported skill groups as manual groups, so automatic grant cleanup is exercised on the live linker group before export.

Scope limits: this suite does not cover all new sword/dagger/trap/Zenith skills, base crafting/equipping workflows, Warband parent removal or ascendancy-change cleanup, or upstream differential DPS parity. New-class gem-filter behavior is outside this suite; importing a gem does not claim that filter workflow is covered. The compatibility-error banner currently overlaps mobile top navigation; class tests verify rejection first, then use an unseeded reload to test persistence and continue export through the normal UI. Full repository and live regression gates remain required before committing or releasing.
