# Gem and skill artwork

Game artwork is copyright **Grinding Gear Games**. These images are separate
from the repository's Apache-2.0-licensed code. PoEDB is a community mirror of the
official game artwork, not its creator.

The optional [PoE 1 catalog](poe1.json) and [PoE 2 catalog](poe2.json) map
game-specific canonical gem IDs to local assets. They do not change the gem or
manifest contracts. Every asset records its SHA-256, original image URL, and
source page. Source documents also have SHA-256 hashes. Runtime selection never
uses localized names or inferred asset paths.

PoEDB's gem tables provide explicit name-to-artwork links. Names and categories
are matched only during export; the `Support` suffix is normalized for PoE 1.
Ambiguous mappings are rejected. PoE 2's remaining granted skills use the
`icon` field of upstream PoB skill definitions, resolved through `SkillAssets.lua`
to a specific slice of its official `gem-icons_64_64_BC1.dds.zst` array. Those
entries record the upstream commit, skill ID, artwork path, and slice. No
passive-tree assets or generated artwork are used.

Image and name anchors must belong to the same table row and have equivalent
target URLs after resolving relative links. Both colored gem classes and the
published `gemitem` class are supported; a table boundary cannot supply a label
for an earlier row's image. Distinct artwork URLs for one name remain ambiguous.
Existing PoB atlas mappings in the input data directory's `gem-icons/poe2.json`
keep their artwork preference when the upstream revision matches. The exporter
regenerates those images from the verified upstream definitions and atlas, which
avoids downloading equivalent mirror artwork for already-covered IDs.

Export with Node.js 24+ (for Zstandard decompression):

```sh
pnpm exec tsx scripts/sync-data/src/exportGemIcons.ts
node scripts/sync-manifest-hashes.mjs
```

Portable defaults are `.cache/gem-icon-sources`, `.cache/upstream-pob2`, and
`apps/web/public/data/gem-icons`. Override with `--source-dir`, `--upstream-poe2`,
`--data-dir`, and `--output`; `WEBPOB_GEM_ICON_SOURCES` and
`WEBPOB_UPSTREAM_POE2` also configure source locations. The PoB checkout is
optional; without it, only mappings published in the gem tables are exported.
The exporter reads the checkout without modifying it.

The source cache retains downloaded HTML and images for repeatable offline
exports. Preserve that cache and the recorded PoB commit when reproducing an
exact export; a fresh online export may reflect newer game data. Only explicit
source URLs are downloaded, and only validated WebP files under 250 KB are
accepted. Identical files share a content-addressed asset. Images load lazily in
fixed slots; unavailable artwork keeps a localized initial and gem color, with
the existing full gem name and active/support badge beside it.

Coverage at this export:

| Game | Active | Support |
| --- | ---: | ---: |
| PoE 1 | 559 / 826 | 274 / 305 |
| PoE 2 | 403 / 407 | 551 / 579 |

The loader also preserves historical curated IDs used in bundled samples.
`bundledCompatibility` reports these additional IDs separately: PoE 1 active
7/7 and support 16/16; PoE 2 active 6/6 and support 2/2. `compatibilityIds`
records the matching primary ID when available. This name reconciliation happens
only in the exporter; each runtime ID still has an explicit catalog entry.

Each catalog's `coverage` contains the complete `unmapped` ID lists. They include
granted skills, internal supports, historical/removed variants, and entries
without a unique verified mapping. A fallback does not imply that the build or
gem is invalid. `failures` records download or image validation failures; this
export has none.
