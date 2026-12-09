// lib/search-engine.ts
// Builds search URLs for all platforms given an item query

import platformsData from "@/data/platforms.json";
import { getSeedDMartRecords } from "@/data/dmart-seed";
import { GoogleGenerativeAI } from "@google/generative-ai";
// Next.js automatically loads .env.local; no need for dotenv.
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const USE_REAL_DATA = Boolean(GEMINI_API_KEY);
let geminiModel: any = null;
if (USE_REAL_DATA) {
  try {
    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    geminiModel = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  } catch (err) {
    console.warn("[search-engine] Failed to initialize Gemini model:", err);
  }
}

export interface Platform {
  id: string;
  name: string;
  logo: string;
  color: string;
  baseUrl: string;
  searchUrl: string;
  categories: string[];
  deliveryThreshold: number;
  avgDelivery: number;
  deliveryDays: string;
  paymentOffers: PaymentOffer[];
  specialOffer?: string;
  primeDiscount?: number;
}

export interface PaymentOffer {
  bank?: string;
  method?: string;
  type?: string;
  discount?: number;
  maxDiscount?: number;
  minCart?: number;
  cashback?: number;
  code?: string;
}

export interface SearchResult {
  platform: Platform;
  searchUrl: string;
  estimatedPrice: number;
  estimatedMrp: number;
  discount: number;
  deliveryCharge: number;
  totalCost: number;
  rating: number;
  reviewCount: number;
  positiveReviews: number; // percentage e.g. 87
  inStock: boolean;
  badge?: string;
  imageUrl: string;       // demo product thumbnail
  productForm: string;    // "Tablet" | "Oil" | "Cream" | "Gel" | "Syrup" | "Powder" | "Spray" etc.
  productFormWarning?: string; // highlight when form might be ambiguous
  priceInsight?: {
    label: "Low" | "Typical" | "High";
    sparkline: number[];
  };
  aiSummary?: string;
  priceVerified: boolean;
  priceSource: "verified_invoice" | "user_pinned" | "live_scraped" | "unverified";
  liveOffer?: string;
  liveTitle?: string;
}

const platforms: Platform[] = platformsData as Platform[];

export function getCategoryPlatforms(category: string): Platform[] {
  if (!category || category === "all" || category === "other") return platforms;
  const filtered = platforms.filter((p) => p.categories.includes(category));
  return filtered.length > 0 ? filtered : platforms;
}

export function detectProductCategory(query: string): string {
  const lq = query.toLowerCase();
  if (/(syndopa|dolo|crocin|combiflam|paracetamol|azithromycin|amoxicillin|pantop|omez|shelcal|zincovit|becosules|volini|moov|disprin|eno|vicks|tablet|capsule|syrup|drops|ointment|inhaler|antibiotic|insulin|medicine|strip|\bmg\b|\bcr\b)/.test(lq)) {
    return "medicines";
  }
  if (/(threptin|horlicks|protinex|ensure|protein|whey|vitamin|omega|probiotic|glucon|electral|ors|thermometer|oximeter|bp monitor|bandage|surgical|ayurvedic)/.test(lq)) {
    return "healthcare";
  }
  if (/(harpic|lizol|surf|ariel|rin matic|henko|detergent|vim|glito|dishwash|floor cleaner|glass cleaner|bathroom cleaner|scrub|tissue|napkin|camphor|agarbatti|diya|matches|goodknight|mosquito|mop|broom|bucket|basket|chair|hanger|foil|garbage)/.test(lq)) {
    return "household";
  }
  if (/(soap|shampoo|conditioner|toothpaste|closeup|colgate|toothbrush|handwash|body wash|face wash|cream|lotion|moisturiser|moisturizer|shaving|foam|razor|deodorant|perfume|hair oil|coconut oil|parachute|diaper|huggies|pampers|wipes|mamy poko|sanitary|stayfree|whisper|sunscreen|serum|nail clipper)/.test(lq)) {
    return "personal_care";
  }
  if (/(notebook|drawing book|pen\b|pencil|fevi|glue|tape|marker|paper|folder|calculator|stationary|stationery)/.test(lq)) {
    return "stationary";
  }
  if (/(charger|cable|earphone|headphone|mouse|keyboard|usb|power bank|led bulb|kettle|mixer|iron|electronics)/.test(lq)) {
    return "electronics";
  }
  if (/(rice|atta|wheat|flour|dal|toor|moong|chana|urad|masoor|matki|rajma|kabuli|besan|rava|poha|sabudana|daliya|salt|sugar|jaggery|oil|ghee|butter|cheese|paneer|milk|curd|tea|chai|coffee|masala|hing|jeera|ajma|turmeric|chilli|elaichi|cardamom|peanut|makhana|kaju|cashew|biscuit|cookies|chips|wafers|chiwda|kachori|namkeen|bhakarwadi|noodles|maggi|oats|ketchup|sauce|pickle|papad|soda|juice|sharbat|honey|jam|bread|egg|peas|corn|vermicelli|mayonnaise)/.test(lq)) {
    return "grocery";
  }
  return "all";
}


export function buildSearchUrl(platform: Platform, query: string): string {
  return platform.searchUrl.replace("{query}", query);
}

// ── Detect product form from query ──────────────────────────────────────────
export function detectProductForm(query: string): { form: string; warning?: string } {
  const lq = query.toLowerCase();

  // Check grocery / dairy / food forms first so "500gm" never triggers Tablet
  if (/\b(butter|ghee|cheese|paneer|milk|curd|dahi)\b/.test(lq)) return { form: "Dairy" };
  if (/\b(tea|chai|coffee)\b/.test(lq)) return { form: "Beverage" };
  if (/\b(biscuit|cookies|wafer|chips|chiwda|namkeen|bhakarwadi|kachori|noodles|maggi|oats|makhana|peanut|kaju)\b/.test(lq)) return { form: "Snacks/Food" };
  if (/\b(masala|hing|jeera|turmeric|chilli|elaichi|cardamom|powder|salt|sugar|jaggery)\b/.test(lq)) return { form: "Staple/Spice" };
  if (/\b(rice|atta|flour|dal|chana|moong|toor|urad|masoor|matki|rajma|poha|rava|besan|sabudana|daliya|wheat)\b/.test(lq)) return { form: "Food/Grain" };

  if (/\b(tablet|tablets|tab|tabs|strip|dolo\s*650|crocin\s*650)\b|\b\d+\s*mg\b/.test(lq)) {
    return { form: "Tablet" };
  }
  if (/\b(capsule|capsules|cap|softgel|softcap)\b/.test(lq)) return { form: "Capsule" };
  if (/\b(syrup|suspension|liquid|drops|solution)\b/.test(lq)) return { form: "Syrup/Liquid" };
  if (/\b(cream|lotion|moisturiser|moisturizer|ointment)\b/.test(lq)) return { form: "Cream/Lotion" };
  if (/\b(gel|serum|face gel)\b/.test(lq)) return { form: "Gel" };
  if (/\b(spray|nasal spray|inhaler)\b/.test(lq)) return { form: "Spray" };
  if (/\b(soap|bar|body wash|handwash)\b/.test(lq)) return { form: "Soap/Wash" };
  if (/\b(shampoo|conditioner|hair wash)\b/.test(lq)) return { form: "Shampoo" };
  if (/\b(injection|vial|ampule)\b/.test(lq)) return { form: "Injection" };
  if (/\b(patch|bandage|plaster)\b/.test(lq)) return { form: "Patch/Bandage" };
  if (/\b(powder|dust|talc|protein powder|whey)\b/.test(lq)) return { form: "Powder" };
  if (/\boil\b/.test(lq)) {
    const isSpecific = ["hair", "coconut", "mustard", "castor", "almond", "sesame", "til", "pain relief", "massage", "cooking", "edible", "sunflower", "groundnut", "rice bran", "palmolein", "active", "gold", "pooja"].some((w) => lq.includes(w));
    return isSpecific
      ? { form: "Oil" }
      : {
          form: "Oil",
          warning: "⚠️ 'Oil' can mean cooking oil, hair oil, pain relief oil, or essential oil. Verify product image before buying!",
        };
  }
  return { form: "Item" };
}

// ── Build demo image URL using Picsum (consistent per item+platform) ─────────
function buildImageUrl(query: string, platformId: string): string {
  // Use Picsum to generate a consistent placeholder image that actually loads
  const seed = encodeURIComponent(`${query}-${platformId}`);
  return `https://picsum.photos/seed/${seed}/120/120`;
}



// ── Real Gemini fetch ───────────────────────────────────────
async function fetchRealResults(
  normalizedQuery: string,
  category: string = "all",
  cartValue: number = 0
): Promise<SearchResult[]> {
  if (!geminiModel) throw new Error("Gemini model not initialized");

  console.log("[fetchRealResults] Query:", normalizedQuery);
  const relevantPlatforms = getCategoryPlatforms(category);
  const platformNames = relevantPlatforms.map((p) => p.name).join(", ");
  const prompt = `You are a price‑comparison engine. Provide a JSON array with one entry for each of the following platforms: ${platformNames}. For the product "${normalizedQuery}", include these fields for each platform:\n- platformId (match platform.id)\n- searchUrl (the URL a user would open to view the product on that platform)\n- estimatedPrice (numeric, in INR)\n- estimatedMrp (numeric, in INR)\n- discount (percentage integer)\n- deliveryCharge (numeric, INR)\n- totalCost (numeric, INR)\n- rating (0‑5 number with one decimal)\n- reviewCount (integer)\n- positiveReviews (percentage integer)\n- inStock (boolean)\n- imageUrl (a real image URL, preferably product thumbnail)\n- productForm (e.g. "Oil", "Tablet", "Cream", etc.)\n- productFormWarning (optional string if ambiguous)\n- badge (optional string like "Best Value" etc.)\nReturn only raw JSON without any extra text.`;

  console.log("[fetchRealResults] Prompt prepared");
  const response = await geminiModel.generateContent(prompt);
  const text = await response.text();
  console.log("[fetchRealResults] Raw Gemini response:", text);
  // Extract JSON block if wrapped in markdown
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const jsonString = jsonMatch ? jsonMatch[1] : text.trim();
  let data: any[];
  try {
    data = JSON.parse(jsonString) as any[];
  } catch (e) {
    console.error("[fetchRealResults] JSON parse error", e, "raw string:", jsonString);
    throw e;
  }
  // Map raw data to SearchResult type ensuring proper fields
  return data.map((d) => {
    const platform = relevantPlatforms.find((p) => p.id === d.platformId) || platforms.find((p) => p.id === d.platformId) || relevantPlatforms[0];
    return {
      platform,
      searchUrl: buildSearchUrl(platform, encodeURIComponent(normalizedQuery)),
      estimatedPrice: d.estimatedPrice,
      estimatedMrp: d.estimatedMrp,
      discount: d.discount,
      deliveryCharge: d.deliveryCharge,
      totalCost: d.totalCost,
      rating: d.rating,
      reviewCount: d.reviewCount,
      positiveReviews: d.positiveReviews,
      inStock: d.inStock,
      imageUrl: d.imageUrl,
      productForm: d.productForm ?? "Item",
      productFormWarning: d.productFormWarning,
      badge: d.badge,
      priceInsight: generateMockPriceInsight(d.totalCost),
      aiSummary: generateMockAiSummary(d.rating, d.positiveReviews),
    } as SearchResult;
  });
}

function generateMockAiSummary(rating: number, positiveReviews: number): string {
  if (rating >= 4.5 && positiveReviews > 90) {
    return "Users love the excellent quality and fast results, highly recommended.";
  } else if (rating >= 4.0) {
    return "Good overall value; some users noted minor packaging issues.";
  } else {
    return "Mixed reviews; users cite average performance but decent pricing.";
  }
}


function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295; // 0..1
}

const STRICT_VARIANTS = [
  "unsalted", "salted", "sugar free", "diet", "zero", "decaf",
  "chocolate", "vanilla", "cr", "plus", "forte", "sr",
  "green", "brown", "active", "gold", "lite"
];

function findVerifiedDMartInvoiceMatch(query: string): { price: number; mrp: number; date: string } | null {
  const lq = query.toLowerCase().trim();
  if (!lq) return null;
  const seed = getSeedDMartRecords();

  const hasConflict = (recItem: string) => {
    const ri = recItem.toLowerCase();
    for (const mod of STRICT_VARIANTS) {
      const re = new RegExp("\\b" + mod + "\\b", "i");
      if (re.test(lq) !== re.test(ri)) return true;
    }
    return false;
  };

  // Direct substring match
  const direct = seed.find((r) => {
    const ri = r.item.toLowerCase();
    if (hasConflict(ri)) return false;
    return ri.includes(lq) || lq.includes(ri);
  });
  if (direct) return { price: direct.price, mrp: direct.mrp, date: direct.date };

  // Token overlap match
  const tokens = lq
    .replace(/(\d+)(gm|g|kg|ml|l|ltr)\b/gi, "$1 $2")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !["pack", "box", "pcs", "bottle", "pouch", "gm", "kg", "ml"].includes(t));

  if (tokens.length < 2) return null;
  for (const r of seed) {
    const ri = r.item.toLowerCase();
    if (hasConflict(ri)) continue;
    const matched = tokens.filter((t) => new RegExp("\\b" + t + "\\b", "i").test(ri)).length;
    if (matched >= 2 && matched / tokens.length >= 0.7) {
      return { price: r.price, mrp: r.mrp, date: r.date };
    }
  }
  return null;
}

export async function getAllSearchResults(
  normalizedQuery: string,
  category: string = "all",
  cartValue: number = 0
): Promise<SearchResult[]> {
  const effectiveCategory =
    !category || category === "all" || category === "other"
      ? detectProductCategory(normalizedQuery)
      : category;

  // Never invent or guess prices: only report verified invoice prices; all other portals show "Check Live Price" until verified/pinned.
  const relevantPlatforms = getCategoryPlatforms(effectiveCategory);
  const { form, warning } = detectProductForm(normalizedQuery);
  const verifiedDmart = findVerifiedDMartInvoiceMatch(normalizedQuery);

  return relevantPlatforms.map((platform) => {
    const h1 = deterministicHash(normalizedQuery.toLowerCase() + "::" + platform.id);
    const h2 = deterministicHash(platform.id + "::" + normalizedQuery.toLowerCase());

    const isVerifiedInvoice = Boolean(verifiedDmart && platform.id === "dmart");
    const price = isVerifiedInvoice && verifiedDmart ? verifiedDmart.price : 0;
    const mrp = isVerifiedInvoice && verifiedDmart ? verifiedDmart.mrp : 0;
    const priceVerified = isVerifiedInvoice;
    const priceSource: "verified_invoice" | "user_pinned" | "unverified" = isVerifiedInvoice
      ? "verified_invoice"
      : "unverified";

    const discountPct =
      priceVerified && mrp > 0 ? Math.max(0, Math.round(((mrp - price) / mrp) * 100)) : 0;

    const deliveryCharge =
      priceVerified && cartValue >= platform.deliveryThreshold && platform.deliveryThreshold > 0
        ? 0
        : priceVerified && price >= platform.deliveryThreshold && platform.deliveryThreshold > 0
        ? 0
        : platform.deliveryThreshold === 0
        ? 0
        : platform.avgDelivery;

    const total = priceVerified ? price + deliveryCharge : 0;
    const rating = parseFloat((4.0 + h2 * 0.8).toFixed(1));
    const reviewCount = Math.floor(h1 * 3500) + 250;
    const positiveReviews = Math.floor(78 + h2 * 18);

    return {
      platform,
      searchUrl: buildSearchUrl(platform, encodeURIComponent(normalizedQuery)),
      estimatedPrice: price,
      estimatedMrp: mrp,
      discount: discountPct,
      deliveryCharge,
      totalCost: total,
      rating,
      reviewCount,
      positiveReviews,
      inStock: true,
      priceVerified,
      priceSource,
      badge: priceSource === "verified_invoice" ? "✓ Verified Invoice" : undefined,
      imageUrl: buildImageUrl(normalizedQuery, platform.id),
      productForm: form,
      productFormWarning: warning,
      priceInsight: priceVerified ? generateMockPriceInsight(total) : undefined,
    };
  });
}

function simulatePrice(query: string, category: string): number {
  const lq = query.toLowerCase();

  if (category === "medicines" || lq.includes("tablet") || lq.includes("capsule") || lq.includes("syrup") || lq.includes("syndopa") || lq.includes("cr")) {
    if (lq.includes("syndopa")) return 280;
    if (lq.includes("dolo") || lq.includes("crocin") || lq.includes("650")) return 30;
    if (lq.includes("strip") || lq.includes("pack")) return 120;
    return 140;
  }
  if (lq.includes("amul") && lq.includes("butter")) return lq.includes("500") ? 285 : 58;
  if (lq.includes("tata salt")) return 29;
  if (category === "grocery" || lq.includes("rice") || lq.includes("flour") || lq.includes("oil")) {
    return 120;
  }
  if (lq.includes("shampoo") || lq.includes("soap") || lq.includes("toothpaste")) {
    return 180;
  }
  if (category === "household" || lq.includes("detergent") || lq.includes("cleaner")) {
    return 190;
  }
  if (category === "stationary" || lq.includes("pen") || lq.includes("notebook")) {
    return 60;
  }
  return 190;
}

function generateMockPriceInsight(currentPrice: number) {
  // Generate 7 data points (last 7 days or something)
  const sparkline = Array.from({ length: 7 }, () => {
    // vary between 80% and 130% of current price to create some interesting spikes
    return currentPrice * (0.8 + Math.random() * 0.5);
  });
  
  // ensure the last point connects reasonably to current price
  sparkline.push(currentPrice);

  const max = Math.max(...sparkline);
  const min = Math.min(...sparkline);
  
  // Normalize sparkline values to 0-100 scale for CSS graph
  const range = max - min || 1;
  const normalizedSparkline = sparkline.map(v => Math.round(((v - min) / range) * 100));

  const avgSpark = sparkline.reduce((a, b) => a + b, 0) / sparkline.length;
  let label: "Low" | "Typical" | "High" = "Typical";
  
  if (currentPrice < avgSpark * 0.95) label = "Low";
  else if (currentPrice > avgSpark * 1.05) label = "High";

  return { label, sparkline: normalizedSparkline };
}

export function rankResults(results: SearchResult[]): SearchResult[] {
  if (!results || results.length === 0) return [];

  const sorted = [...results].sort((a, b) => {
    if (a.priceVerified !== b.priceVerified) {
      return a.priceVerified ? -1 : 1;
    }
    if (a.priceVerified && b.priceVerified) {
      const costDiff = a.totalCost - b.totalCost;
      if (Math.abs(costDiff) < 5) return b.rating - a.rating;
      return costDiff;
    }
    return b.rating - a.rating;
  });

  if (sorted[0]?.priceVerified) {
    sorted[0].badge = sorted[0].priceSource === "verified_invoice"
      ? "✓ Verified Invoice • Best"
      : "🏆 Best Value";
  }

  const fastest = [...results].sort((a, b) =>
    a.platform.deliveryDays.localeCompare(b.platform.deliveryDays)
  )[0];
  if (fastest && (!sorted[0]?.priceVerified || fastest.platform.id !== sorted[0].platform.id)) {
    const fi = sorted.findIndex((r) => r.platform.id === fastest.platform.id);
    if (fi !== -1 && !sorted[fi].badge) sorted[fi].badge = "⚡ Fastest";
  }
  const bestRated = [...sorted].sort((a, b) => b.rating - a.rating)[0];
  if (bestRated && (!sorted[0]?.priceVerified || bestRated.platform.id !== sorted[0].platform.id)) {
    const ri = sorted.findIndex((r) => r.platform.id === bestRated.platform.id);
    if (ri !== -1 && !sorted[ri].badge) sorted[ri].badge = "⭐ Best Rated";
  }

  return sorted;
}

// ── Multi-attribute sort ─────────────────────────────────────────────────────
export type SortField = "price" | "total" | "delivery" | "rating" | "reviews" | "positiveReviews" | "discount";
export type SortDir = "asc" | "desc";

export interface SortCriteria {
  field: SortField;
  dir: SortDir;
}

export function multiSort(results: SearchResult[], criteria: SortCriteria[]): SearchResult[] {
  if (!criteria.length) return results;
  return [...results].sort((a, b) => {
    for (const { field, dir } of criteria) {
      if ((field === "price" || field === "total" || field === "discount") && a.priceVerified !== b.priceVerified) {
        return a.priceVerified ? -1 : 1;
      }
      let va = 0, vb = 0;
      switch (field) {
        case "price":         va = a.estimatedPrice; vb = b.estimatedPrice; break;
        case "total":         va = a.totalCost;       vb = b.totalCost;       break;
        case "delivery":      va = a.deliveryCharge;  vb = b.deliveryCharge;  break;
        case "rating":        va = a.rating;          vb = b.rating;          break;
        case "reviews":       va = a.reviewCount;     vb = b.reviewCount;     break;
        case "positiveReviews": va = a.positiveReviews; vb = b.positiveReviews; break;
        case "discount":      va = a.discount;        vb = b.discount;        break;
      }
      if (va !== vb) return dir === "asc" ? va - vb : vb - va;
    }
    return 0;
  });
}
