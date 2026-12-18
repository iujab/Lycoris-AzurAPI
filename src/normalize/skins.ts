import type { Ship } from "../schema/output/ship.js";
import type {
  ShipSkinTemplate,
  ShopTemplate,
} from "../schema/raw/index.js";
import { PAINTINGS_URL } from "../config.js";

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export interface SkinsInputs {
  groupType: string;
  skinTemplate: ShipSkinTemplate;
  shopTemplate: ShopTemplate;
  thumbnailBaseUrl?: string;
  /** Set of available painting filenames (lowercase, no extension) for variant lookup. */
  availablePaintings?: Set<string>;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const DEFAULT_BASE_URL = PAINTINGS_URL;

/**
 * Returns true if l2d_animations is non-empty
 * (Array with length > 0, or object with at least one key).
 */
function hasLive2d(l2dAnimations: unknown): boolean {
  if (l2dAnimations === undefined || l2dAnimations === null) return false;
  if (Array.isArray(l2dAnimations)) return l2dAnimations.length > 0;
  if (typeof l2dAnimations === "object") {
    return Object.keys(l2dAnimations as Record<string, unknown>).length > 0;
  }
  return false;
}

/**
 * Returns true if the shop entry's `time` value represents "always"
 * (i.e. the string "always").
 */
function isAlwaysAvailable(time: unknown): boolean {
  return time === "always";
}

/**
 * Pick the preferred main-image painting suffix.
 *
 *   1. {painting}_rw  — character layer without background (preferred display)
 *   2. {painting}     — plain EN file (fallback)
 *
 * `_hx` variants are never considered. The skin template's `painting` values
 * are verified to never contain `_hx`, so checking a literal `_rw` suffix
 * can't accidentally resolve to an `_hx_rw` / `_rw_hx` sibling.
 *
 * When `available` is undefined we fall back to the plain painting — the
 * build can't prove a suffix exists without a directory scan, and emitting
 * a URL that 404s is worse than skipping the preference.
 */
/**
 * Resolve the painting name to use for a skin's image files.
 *
 * Some skin rows reference a painting that the client never ships as its own
 * art. ASMR companion rows (e.g. `hu_2_asmr`) duplicate an existing skin for
 * the voice feature and reuse that skin's art, so when neither `{painting}`
 * nor `{painting}_rw` exists we fall back to the painting without the
 * `_asmr` suffix. Without a directory scan (`available` undefined) the
 * painting is returned unchanged.
 */
export function resolvePainting(
  painting: string,
  available: Set<string> | undefined,
): string {
  if (available === undefined) return painting;
  const exists = (p: string) => {
    const lower = p.toLowerCase();
    return available.has(lower) || available.has(`${lower}_rw`);
  };
  if (exists(painting)) return painting;
  const stripped = painting.replace(/_asmr$/i, "");
  if (stripped !== painting && exists(stripped)) return stripped;
  return painting;
}

function preferredMainSuffix(
  painting: string,
  available: Set<string> | undefined,
): "" | "_rw" {
  if (available === undefined) return "";
  const lower = painting.toLowerCase();
  if (available.has(`${lower}_rw`)) return "_rw";
  return "";
}

/**
 * Build the variant images map for a skin painting.
 *
 * Variant mapping:
 *   {name}.webp        → "censored" (EN-region file, may be censored, WITH background)
 *   {name}_rw.webp     → "censored_nobg" (EN character layer without background)
 *   {name}_n.webp      → "uncensored" (JP/original version)
 *   {name}_n_rw.webp   → "uncensored_nobg" (JP character without background)
 *   {name}_bj.webp     → "background" (background layer only)
 *
 * `default` is an alias for the preferred main image (see `preferredMainSuffix`),
 * which biases toward `_rw` when available and falls back to the plain file.
 */
function buildVariantImages(
  painting: string,
  baseUrl: string,
  available: Set<string> | undefined,
  mainSuffix: "" | "_rw",
): Ship["skins"][number]["images"] {
  const lower = painting.toLowerCase();
  const has = (suffix: string) => {
    const key = suffix === "" ? lower : `${lower}${suffix}`;
    return available ? available.has(key) : true;
  };
  const url = (suffix: string) =>
    `${baseUrl}/${painting}${suffix}.webp`;

  const images: NonNullable<Ship["skins"][number]["images"]> = {};

  if (has(mainSuffix)) images.default = url(mainSuffix);
  if (has(""))        images.censored = url("");
  if (has("_rw"))     images.censored_nobg = url("_rw");
  if (has("_n"))      images.uncensored = url("_n");
  if (has("_n_rw"))   images.uncensored_nobg = url("_n_rw");
  if (has("_bj"))     images.background = url("_bj");

  return Object.keys(images).length > 0 ? images : undefined;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function normalizeSkins(inputs: SkinsInputs): { skins: Ship["skins"] } {
  const { groupType, skinTemplate, shopTemplate, thumbnailBaseUrl, availablePaintings } = inputs;
  const base = thumbnailBaseUrl ?? DEFAULT_BASE_URL;
  const groupTypeNum = Number(groupType);

  // Filter skin rows belonging to this ship group, then sort by skin ID ascending
  const skinEntries = Object.entries(skinTemplate)
    .filter(([, row]) => row !== undefined && row.ship_group === groupTypeNum)
    .sort(([a], [b]) => {
      const diff = Number(a) - Number(b);
      return diff;
    });

  if (skinEntries.length === 0) {
    return { skins: [] };
  }

  const skins: Ship["skins"] = [];

  for (const [skinId, row] of skinEntries) {
    if (row === undefined) continue;

    // name: row.name if non-empty, else row.desc if non-empty, else "(unnamed)"
    const name =
      row.name.trim().length > 0
        ? row.name.trim()
        : (row.desc?.trim().length ?? 0) > 0
          ? (row.desc?.trim() ?? "(unnamed)")
          : "(unnamed)";

    // Pick the preferred main image suffix (prefers _rw over plain).
    const painting = resolvePainting(row.painting, availablePaintings);
    const mainSuffix = preferredMainSuffix(painting, availablePaintings);
    const image = `${base}/${painting}${mainSuffix}.webp`;

    // shop info
    const shopId = row.shop_id;
    let cost: number | undefined;
    let isAlways = false;
    let hasValidShop = false;

    if (shopId !== undefined && shopId !== 0) {
      const shopEntry = shopTemplate[String(shopId)];
      if (shopEntry !== undefined) {
        const isShopGenre =
          shopEntry.genre === "skin_shop" || shopEntry.effect_args !== undefined;
        const resourceNum = shopEntry.resource_num;
        if (isShopGenre && resourceNum !== undefined && resourceNum > 0) {
          cost = resourceNum;
        }
        isAlways = isAlwaysAvailable(shopEntry.time);
        hasValidShop = true;
      }
    }

    // obtainedFrom heuristic
    let obtainedFrom: string;
    if (row.skin_type === -1) {
      obtainedFrom = "Default";
    } else if (hasValidShop && isAlways) {
      obtainedFrom = "Skin Shop";
    } else if (shopId !== undefined && shopId !== 0) {
      obtainedFrom = "Limited (Event)";
    } else if (
      row.skin_type === 7 ||
      name.toLowerCase().includes("pledge")
    ) {
      obtainedFrom = "Wedding";
    } else {
      obtainedFrom = "Special";
    }

    // live2dModel
    const live2dModel = hasLive2d(row.l2d_animations) ? true : undefined;

    const info: Ship["skins"][number]["info"] = {
      ...(cost !== undefined ? { cost } : {}),
      obtainedFrom,
      ...(live2dModel !== undefined ? { live2dModel } : {}),
      enClient: "Yes",
    };

    // Build variant images object
    const images = buildVariantImages(painting, base, availablePaintings, mainSuffix);

    skins.push({ name, image, images, info });
  }

  return { skins };
}
