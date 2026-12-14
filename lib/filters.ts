// Faceted-filter helpers for the product catalog.
//
// The catalog filters on values derived from each product's free-form
// `specifications` map (colorTemp, base, lumens). These classifiers bucket those
// raw strings into a small, stable set of keys, and `buildFacets` reports only
// the buckets that actually occur in the data — so the UI never renders an empty
// option. All functions are pure and data-driven; adding products with new spec
// values automatically surfaces the matching facets.
import type { Product } from "./types";
import { rawSpecValue } from "./specs";

/* ----------------------------- Color temperature ---------------------------- */

export type ColorTempKey = "warm" | "neutral" | "cool" | "tunable" | "rgb";
export const COLOR_TEMP_ORDER: ColorTempKey[] = [
  "warm",
  "neutral",
  "cool",
  "tunable",
  "rgb",
];

/** Bucket a raw colorTemp string ("2700K", "2700–6500K", "RGB") into a key. */
export function classifyColorTemp(raw: string | undefined): ColorTempKey | null {
  if (!raw) return null;
  const v = raw.trim().toUpperCase();
  if (v.includes("RGB")) return "rgb";
  // A numeric range (e.g. "2700–6500K") means tunable white.
  if (/\d\s*[–-]\s*\d/.test(v)) return "tunable";
  const k = parseInt(v, 10);
  if (Number.isNaN(k)) return null;
  if (k <= 3000) return "warm";
  if (k <= 4500) return "neutral";
  return "cool";
}

/* --------------------------------- Socket ---------------------------------- */

export type SocketKey = "e27" | "e14" | "gu10" | "integrated";
export const SOCKET_ORDER: SocketKey[] = ["e27", "e14", "gu10", "integrated"];

/** Bucket a raw base string ("E27", "GU10", "—") into a socket key. */
export function classifySocket(raw: string | undefined): SocketKey {
  const v = (raw ?? "").trim().toUpperCase();
  if (v === "E27") return "e27";
  if (v === "E14") return "e14";
  if (v === "GU10") return "gu10";
  return "integrated"; // "—", "", or any non-socket value
}

/* ------------------------------- Brightness -------------------------------- */

export type LumensKey = "ambient" | "cozy" | "bright" | "powerful";
export const LUMENS_ORDER: LumensKey[] = [
  "ambient",
  "cozy",
  "bright",
  "powerful",
];

/** Bucket a raw lumens value into a brightness key. */
export function classifyLumens(raw: string | undefined): LumensKey | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n <= 400) return "ambient";
  if (n <= 1000) return "cozy";
  if (n <= 2000) return "bright";
  return "powerful";
}

/* -------------------------------- Facets ----------------------------------- */

export type Facets = {
  colorTemps: ColorTempKey[];
  sockets: SocketKey[];
  lumens: LumensKey[];
};

/** Distinct, present facet options across the given products, in display order. */
export function buildFacets(products: Product[]): Facets {
  const colors = new Set<ColorTempKey>();
  const sockets = new Set<SocketKey>();
  const lumens = new Set<LumensKey>();
  for (const p of products) {
    const ct = classifyColorTemp(rawSpecValue(p.specifications, "colorTemp"));
    if (ct) colors.add(ct);
    sockets.add(classifySocket(rawSpecValue(p.specifications, "base")));
    const lm = classifyLumens(rawSpecValue(p.specifications, "lumens"));
    if (lm) lumens.add(lm);
  }
  return {
    colorTemps: COLOR_TEMP_ORDER.filter((k) => colors.has(k)),
    sockets: SOCKET_ORDER.filter((k) => sockets.has(k)),
    lumens: LUMENS_ORDER.filter((k) => lumens.has(k)),
  };
}

/* --------------------------------- Price ----------------------------------- */

// Fixed low/mid buckets for the "Preț max" facet. The top bucket is not fixed —
// it is the actual catalog ceiling (see `priceCeiling`), so the priciest product
// is always reachable no matter how high it is priced.
const PRICE_BUCKETS = [200, 500, 1200] as const;

/**
 * The highest price the filter needs to admit: the dearest product in the
 * catalog, rounded up to a clean hundred, and never below the top fixed bucket.
 * At this value the max-price filter is effectively "no limit".
 */
/** What the customer actually pays: the reduced price when one is set. */
/** Products per catalog page — shared by the client grid and the server's JSON-LD/metadata. */
export const PAGE_SIZE = 9;

export function effectivePrice(p: { price: number; reducedPrice: number | null }): number {
  return p.reducedPrice ?? p.price;
}

export function priceCeiling(products: { price: number }[]): number {
  const max = products.reduce((m, p) => Math.max(m, p.price), 0);
  return Math.max(PRICE_BUCKETS.at(-1)!, Math.ceil(max / 100) * 100);
}

/** The max-price pills for a given ceiling: fixed buckets below it, then it. */
export function priceSteps(ceiling: number): number[] {
  return [...PRICE_BUCKETS.filter((b) => b < ceiling), ceiling];
}

/* --------------------------------- Sort ------------------------------------ */

export type SortKey = "featured" | "price-asc" | "price-desc";
export const SORT_KEYS: SortKey[] = ["featured", "price-asc", "price-desc"];
export const DEFAULT_SORT: SortKey = "featured";

export function isSortKey(v: string | undefined): v is SortKey {
  return v === "featured" || v === "price-asc" || v === "price-desc";
}

/** Whether any unit is sellable: a variant product needs one variant in stock. */
export function isInStock(p: Product): boolean {
  return p.hasVariants && p.variants.length > 0
    ? p.variants.some((v) => v.stock > 0)
    : p.stock > 0;
}

/**
 * Return a sorted copy of the list for the given sort key. On a category page
 * (`inCategory`) the default sort is the order the admin dragged the category's
 * products into; the bare catalog keeps featured-first. Whatever the key,
 * out-of-stock products sink to the end, keeping their relative order.
 */
export function sortProducts(list: Product[], key: SortKey, inCategory = false): Product[] {
  const sorted = orderBy(list.slice(), key, inCategory);
  return [...sorted.filter(isInStock), ...sorted.filter((p) => !isInStock(p))];
}

function orderBy(copy: Product[], key: SortKey, inCategory: boolean): Product[] {
  switch (key) {
    case "price-asc":
      return copy.sort((a, b) => effectivePrice(a) - effectivePrice(b));
    case "price-desc":
      return copy.sort((a, b) => effectivePrice(b) - effectivePrice(a));
    case "featured":
    default:
      if (inCategory) return copy.sort((a, b) => a.categoryOrder - b.categoryOrder);
      return copy.sort((a, b) => {
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        return a.featuredOrder - b.featuredOrder;
      });
  }
}
