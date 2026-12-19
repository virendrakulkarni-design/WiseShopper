// lib/brand-portals.ts
// Resolves the official brand / manufacturer / owner portal for a queried product
// (e.g. Dr. Ortho -> drorthooil.com, Sharangdhar -> sharangdhar.com, and dynamic discovery via Gemini).

import { GoogleGenerativeAI } from "@google/generative-ai";
import type { Platform } from "./search-engine";

interface CuratedBrandPortal {
  id: string;
  brandName: string;
  patterns: RegExp[];
  baseUrl: string;
  searchUrl: string;
  color: string;
  categories: string[];
  deliveryThreshold: number;
  avgDelivery: number;
  deliveryDays: string;
  specialOffer?: string;
  /** Optional query rewrite for the owner's own site (e.g. brand aliases/spelling). */
  rewriteQuery?: (rawQuery: string) => string;
}

const CURATED_BRAND_PORTALS: CuratedBrandPortal[] = [
  {
    id: "owner_drortho",
    brandName: "Dr. Ortho",
    patterns: [/\bdr\.?\s*ortho\b/i, /\bdrortho\b/i],
    baseUrl: "https://drorthooil.com",
    searchUrl: "https://drorthooil.com/search?q={query}",
    color: "#C8102E",
    categories: ["medicines", "healthcare", "ayurvedic", "personal_care"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Dr. Ortho D2C Store",
  },
  {
    id: "owner_sharangdhar",
    brandName: "Sharangdhar",
    patterns: [/\bsharangdhar\b/i],
    baseUrl: "https://sharangdhar.com",
    searchUrl: "https://sharangdhar.com/search?q={query}",
    color: "#15803D",
    categories: ["medicines", "healthcare", "ayurvedic"],
    deliveryThreshold: 500,
    avgDelivery: 60,
    deliveryDays: "3-6",
    specialOffer: "Official Sharangdhar Pharmacy Store",
    rewriteQuery: (rawQuery: string) => {
      if (/\bbrain\s*calm\b/i.test(rawQuery)) {
        return "Brenkam";
      }
      return rawQuery.replace(/\bsharangdhar\b/gi, "").replace(/\s+/g, " ").trim() || rawQuery;
    },
  },
  {
    id: "owner_patanjali",
    brandName: "Patanjali",
    patterns: [/\bpatanjali\b/i, /\bdivya\s+(?:pharmacy|peya|mukta|medohar|swasari|coronil)\b/i],
    baseUrl: "https://www.patanjaliayurved.net",
    searchUrl: "https://www.patanjaliayurved.net/search?q={query}",
    color: "#E65100",
    categories: ["medicines", "healthcare", "ayurvedic", "grocery", "personal_care"],
    deliveryThreshold: 1000,
    avgDelivery: 60,
    deliveryDays: "3-5",
    specialOffer: "Official Patanjali Ayurved Store",
  },
  {
    id: "owner_dabur",
    brandName: "Dabur",
    patterns: [/\bdabur\b/i, /\bchyawanprash\b/i, /\bhonitus\b/i, /\bpudinhara\b/i],
    baseUrl: "https://www.daburshop.com",
    searchUrl: "https://www.daburshop.com/search?q={query}",
    color: "#B91C1C",
    categories: ["medicines", "healthcare", "ayurvedic", "grocery", "personal_care"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Dabur Shop",
  },
  {
    id: "owner_baidyanath",
    brandName: "Baidyanath",
    patterns: [/\bbaidyanath\b/i],
    baseUrl: "https://www.baidyanath.co.in",
    searchUrl: "https://www.baidyanath.co.in/search?q={query}",
    color: "#991B1B",
    categories: ["medicines", "healthcare", "ayurvedic"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Baidyanath Store",
  },
  {
    id: "owner_himalaya",
    brandName: "Himalaya Wellness",
    patterns: [/\bhimalaya\b/i, /\bliv\.?\s*52\b/i, /\bseptilin\b/i, /\bcystone\b/i],
    baseUrl: "https://himalayawellness.in",
    searchUrl: "https://himalayawellness.in/search?q={query}",
    color: "#0F766E",
    categories: ["medicines", "healthcare", "ayurvedic", "personal_care"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Himalaya Wellness Store",
  },
  {
    id: "owner_zandu",
    brandName: "Zandu Care",
    patterns: [/\bzandu\b/i, /\bpancharishta\b/i],
    baseUrl: "https://zanducare.com",
    searchUrl: "https://zanducare.com/search?q={query}",
    color: "#D97706",
    categories: ["medicines", "healthcare", "ayurvedic"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Zandu Care Store",
  },
  {
    id: "owner_kapiva",
    brandName: "Kapiva",
    patterns: [/\bkapiva\b/i],
    baseUrl: "https://kapiva.in",
    searchUrl: "https://kapiva.in/search?q={query}",
    color: "#047857",
    categories: ["medicines", "healthcare", "ayurvedic", "vitamins"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Kapiva Store",
  },
  {
    id: "owner_srisritattva",
    brandName: "Sri Sri Tattva",
    patterns: [/\bsri\s*sri\s*tattva\b/i, /\bsri\s*sri\b/i],
    baseUrl: "https://www.srisritattva.com",
    searchUrl: "https://www.srisritattva.com/search?q={query}",
    color: "#B45309",
    categories: ["medicines", "healthcare", "ayurvedic", "grocery", "personal_care"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Sri Sri Tattva Store",
  },
  {
    id: "owner_kottakkal",
    brandName: "Kottakkal AVS",
    patterns: [/\bkottakkal\b/i, /\barya\s*vaidya\s*sala\b/i],
    baseUrl: "https://www.aryavaidyashala.com",
    searchUrl: "https://www.aryavaidyashala.com/catalogsearch/result/?q={query}",
    color: "#7C2D12",
    categories: ["medicines", "healthcare", "ayurvedic"],
    deliveryThreshold: 500,
    avgDelivery: 60,
    deliveryDays: "4-6",
    specialOffer: "Official Kottakkal AVS Store",
  },
  {
    id: "owner_organicindia",
    brandName: "Organic India",
    patterns: [/\borganic\s+india\b/i],
    baseUrl: "https://www.organicindia.com",
    searchUrl: "https://www.organicindia.com/search?q={query}",
    color: "#166534",
    categories: ["healthcare", "ayurvedic", "grocery", "vitamins"],
    deliveryThreshold: 499,
    avgDelivery: 50,
    deliveryDays: "3-5",
    specialOffer: "Official Organic India Store",
  },
  {
    id: "owner_mamaearth",
    brandName: "Mamaearth",
    patterns: [/\bmamaearth\b/i],
    baseUrl: "https://mamaearth.in",
    searchUrl: "https://mamaearth.in/search?q={query}",
    color: "#0284C7",
    categories: ["personal_care", "healthcare"],
    deliveryThreshold: 399,
    avgDelivery: 40,
    deliveryDays: "2-4",
    specialOffer: "Official Mamaearth Store",
  },
  {
    id: "owner_minimalist",
    brandName: "Minimalist",
    patterns: [/\bminimalist\b/i],
    baseUrl: "https://beminimalist.co",
    searchUrl: "https://beminimalist.co/search?q={query}",
    color: "#18181B",
    categories: ["personal_care"],
    deliveryThreshold: 399,
    avgDelivery: 40,
    deliveryDays: "2-4",
    specialOffer: "Official Minimalist Store",
  },
  {
    id: "owner_amul",
    brandName: "Amul",
    patterns: [/\bamul\b/i],
    baseUrl: "https://shop.amul.com",
    searchUrl: "https://shop.amul.com/en/search?q={query}",
    color: "#DC2626",
    categories: ["grocery", "dairy", "beverages"],
    deliveryThreshold: 0,
    avgDelivery: 0,
    deliveryDays: "2-4",
    specialOffer: "Official Amul Shop",
  },
  {
    id: "owner_boat",
    brandName: "boAt",
    patterns: [/\bboat\b/i],
    baseUrl: "https://www.boat-lifestyle.com",
    searchUrl: "https://www.boat-lifestyle.com/search?q={query}",
    color: "#E11D48",
    categories: ["electronics"],
    deliveryThreshold: 0,
    avgDelivery: 0,
    deliveryDays: "2-4",
    specialOffer: "Official boAt Store",
  },
];

const AGGREGATOR_DOMAINS = [
  "amazon.",
  "flipkart.",
  "1mg.",
  "netmeds.",
  "apollopharmacy.",
  "medplusmart.",
  "pharmeasy.",
  "bigbasket.",
  "blinkit.",
  "zeptonow.",
  "jiomart.",
  "dmart.",
  "swiggy.",
  "nykaa.",
  "meesho.",
  "snapdeal.",
  "indiamart.",
  "justdial.",
  "healthmug.",
  "ayurmedinfo.",
];

const dynamicPortalCache = new Map<string, Platform | null>();

function buildCuratedPlatform(entry: CuratedBrandPortal, rawQuery: string): Platform {
  const ownerSearchQuery = entry.rewriteQuery ? entry.rewriteQuery(rawQuery) : rawQuery;
  return {
    id: entry.id,
    name: `${entry.brandName} (Official)`,
    logo: "🏢",
    color: entry.color,
    baseUrl: entry.baseUrl,
    searchUrl: entry.searchUrl,
    categories: entry.categories,
    deliveryThreshold: entry.deliveryThreshold,
    avgDelivery: entry.avgDelivery,
    deliveryDays: entry.deliveryDays,
    paymentOffers: [{ method: "UPI / Card", cashback: 0 }],
    specialOffer: entry.specialOffer,
    isOwnerPortal: true,
    ownerBrand: entry.brandName,
    ownerSearchQuery,
  };
}

export function matchCuratedBrandPortal(query: string): Platform | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  for (const entry of CURATED_BRAND_PORTALS) {
    if (entry.patterns.some((re) => re.test(trimmed))) {
      return buildCuratedPlatform(entry, trimmed);
    }
  }
  return null;
}

async function isReachableUrl(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok || res.status === 405 || res.status === 403) return true;
    return false;
  } catch {
    return false;
  }
}

async function discoverOwnerPortalWithGemini(query: string): Promise<Platform | null> {
  const apiKey = process.env.GEMINI_API_KEY || "";
  if (!apiKey) return null;

  const cacheKey = query.toLowerCase().trim();
  if (dynamicPortalCache.has(cacheKey)) {
    return dynamicPortalCache.get(cacheKey) ?? null;
  }

  // Skip generic single-word grocery/commodity queries with no brand
  const words = cacheKey.split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    dynamicPortalCache.set(cacheKey, null);
    return null;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
    const prompt = `Identify if the Indian consumer/medicine/grocery product "${query}" has a specific brand/manufacturer/owner with an official Indian online D2C store or official brand portal where consumers can view prices or buy directly.
Do NOT return marketplaces or pharmacies like Amazon, Flipkart, 1mg, Netmeds, PharmEasy, Apollo, Blinkit, BigBasket, JioMart, Healthmug.
Only return an official store if you are confident the brand operates one in India.
Return ONLY raw JSON (no markdown):
{
  "hasOfficialStore": boolean,
  "brandName": string,
  "baseUrl": string,
  "searchUrlTemplate": string,
  "productSearchQuery": string
}
Where searchUrlTemplate uses "{query}" placeholder (e.g. "https://example.com/search?q={query}").`;

    const result = await Promise.race([
      model.generateContent(prompt),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
    ]);

    const raw = result.response.text().trim();
    const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[1] : raw);

    if (!parsed?.hasOfficialStore || !parsed?.baseUrl || !parsed?.brandName) {
      dynamicPortalCache.set(cacheKey, null);
      return null;
    }

    const baseUrl = String(parsed.baseUrl).trim().replace(/\/+$/, "");
    if (!/^https:\/\//i.test(baseUrl)) {
      dynamicPortalCache.set(cacheKey, null);
      return null;
    }

    const lowerBase = baseUrl.toLowerCase();
    if (AGGREGATOR_DOMAINS.some((d) => lowerBase.includes(d))) {
      dynamicPortalCache.set(cacheKey, null);
      return null;
    }

    let searchUrlTemplate = String(parsed.searchUrlTemplate || "").trim();
    if (!searchUrlTemplate.startsWith("https://")) {
      searchUrlTemplate = `${baseUrl}/search?q={query}`;
    } else if (!searchUrlTemplate.includes("{query}")) {
      searchUrlTemplate = `${baseUrl}/search?q={query}`;
    }

    const reachable = await isReachableUrl(baseUrl);
    if (!reachable) {
      dynamicPortalCache.set(cacheKey, null);
      return null;
    }

    const slug = String(parsed.brandName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");

    const platform: Platform = {
      id: `owner_${slug || "brand"}`,
      name: `${parsed.brandName} (Official)`,
      logo: "🏢",
      color: "#0F766E",
      baseUrl,
      searchUrl: searchUrlTemplate,
      categories: ["medicines", "healthcare", "ayurvedic", "grocery", "personal_care", "electronics"],
      deliveryThreshold: 499,
      avgDelivery: 50,
      deliveryDays: "3-5",
      paymentOffers: [{ method: "UPI / Card", cashback: 0 }],
      specialOffer: `Official ${parsed.brandName} Portal`,
      isOwnerPortal: true,
      ownerBrand: String(parsed.brandName),
      ownerSearchQuery: parsed.productSearchQuery ? String(parsed.productSearchQuery).trim() : query,
    };

    dynamicPortalCache.set(cacheKey, platform);
    return platform;
  } catch {
    dynamicPortalCache.set(cacheKey, null);
    return null;
  }
}

/**
 * Resolves the product owner/brand's official portal if applicable.
 */
export async function resolveOwnerPortal(query: string): Promise<Platform | null> {
  const curated = matchCuratedBrandPortal(query);
  if (curated) return curated;
  return discoverOwnerPortalWithGemini(query);
}
