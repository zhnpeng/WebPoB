# Equipment and item artwork

Game artwork is copyright **Grinding Gear Games**. These images are separate
from the repository's Apache-2.0-licensed code. PoEDB and `web.poecdn.com` serve the
official game artwork owned by Grinding Gear Games.

The optional [PoE 1 catalog](poe1.json) and [PoE 2 catalog](poe2.json) map
canonical English base item names and unique item names to coordinates inside
local WebP sprite atlases (`poe1-*.webp`, `poe2-*.webp`). Packing textures into
multi-sheet atlases keeps HTTP requests and `manifest.json` hash entries compact
while distinguishing unique-specific artwork from normal, magic, and rare base
artwork across weapons, off-hands, armour, jewellery, flasks, PoE 2 charms,
socketed jewels, tinctures, grafts, and PoE 2 runes/soul cores.

Every atlas sheet records its dimensions and SHA-256 digest in the catalog.
Runtime lookup normalizes canonical item names (or resolves localized `zh-CN` /
`zh-TW` names through loaded item dictionaries and catalog aliases) without
calling external image CDNs at runtime. Missing mappings or load failures render
deterministic slot silhouettes without broken images or layout shift.

Regenerate with:

```sh
pnpm exec tsx scripts/sync-data/src/exportItemIcons.ts
node scripts/sync-manifest-hashes.mjs
```

Portable defaults read source tables and cached raw textures from
`.cache/item-icon-sources` (override via `--source-dir` or
`WEBPOB_ITEM_ICON_SOURCES`) and write atlases to
`apps/web/public/data/item-icons`.
