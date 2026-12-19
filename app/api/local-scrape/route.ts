// app/api/local-scrape/route.ts
// Opens local Chrome/Edge tabs via Playwright on the user's PC, scrapes rendered live prices & offers,
// and closes every tab automatically. Disabled on Vercel serverless (returns supported: false).

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface ScrapeTarget {
  id: string;
  name: string;
  searchUrl: string;
  isOwnerPortal?: boolean;
  ownerBrand?: string;
  ownerSearchQuery?: string;
}

export interface ScrapedPlatformResult {
  platformId: string;
  status: "ok" | "blocked" | "not_found" | "error";
  price?: number;
  mrp?: number;
  deliveryFee?: number;
  title?: string;
  imageUrl?: string;
  offerText?: string;
  inStock?: boolean;
  specMismatch?: boolean;
  specNote?: string;
  reason?: string;
}

const PINCODE_COORDS: Record<string, { latitude: number; longitude: number }> = {
  "411017": { latitude: 18.5913, longitude: 73.7915 }, // Pimpri / Rahatani, Pune
  "411001": { latitude: 18.5204, longitude: 73.8567 }, // Pune Central
  "400001": { latitude: 18.9388, longitude: 72.8354 }, // Mumbai
  "560001": { latitude: 12.9716, longitude: 77.5946 }, // Bengaluru
  "110001": { latitude: 28.6139, longitude: 77.209 },  // New Delhi
};

async function launchLocalBrowser() {
  const { chromium } = await import("playwright-core");
  for (const channel of ["chrome", "msedge"] as const) {
    try {
      return await chromium.launch({
        channel,
        headless: true,
        args: ["--disable-blink-features=AutomationControlled"],
      });
    } catch {
      // Try next installed browser channel
    }
  }
  return null;
}

async function scrapeSingleTab(
  context: Awaited<ReturnType<NonNullable<Awaited<ReturnType<typeof launchLocalBrowser>>>["newContext"]>>,
  target: ScrapeTarget,
  query: string,
  fullSpecQuery?: string
): Promise<ScrapedPlatformResult> {
  const page = await context.newPage();
  try {
    try {
      await page.goto(target.searchUrl, { waitUntil: "domcontentloaded", timeout: 18000 });
    } catch {
      // Heavy D2C storefronts may hold domcontentloaded on third-party scripts; continue if body is rendering
      await page.waitForSelector("body", { timeout: 4000 });
    }
    if (target.id === "blinkit") {
      const detectBtn = page.getByText("Detect my location", { exact: false }).first();
      if (await detectBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await detectBtn.click().catch(() => {});
        await page.waitForTimeout(1800);
      }
    }
    await page
      .waitForFunction(() => /(?:₹|Rs\.?\s*)[1-9]\d*/i.test(document.body?.innerText || ""), { timeout: 7500 })
      .catch(() => {});
    await page.waitForTimeout(1200);

    const effectiveQuery = (target.ownerSearchQuery || query).trim();
    const isOwnerPortal = Boolean(target.isOwnerPortal || target.id.startsWith("owner_"));
    const ownerBrand = target.ownerBrand || "";

    const extracted = await page.evaluate(
      ({
        rawQuery,
        specQuery,
        isOwner,
        brandName,
      }: {
        rawQuery: string;
        specQuery: string;
        isOwner: boolean;
        brandName: string;
      }) => {
      const bodyText = (document.body?.innerText || "").slice(0, 20000);
      const lowerBody = bodyText.toLowerCase();

      if (
        /verify you are human|captcha|robot check|are you a robot|access denied|cloudflare/i.test(
          lowerBody
        ) &&
        bodyText.length < 2500
      ) {
        return { status: "blocked" as const, reason: "Human check / bot gate" };
      }

      const brandTokens = isOwner && brandName
        ? brandName.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2)
        : [];

      const allTokens = rawQuery
        .toLowerCase()
        .replace(/(\d+)(gm|g|kg|ml|l|ltr)\b/gi, "$1 $2")
        .split(/[^a-z0-9]+/)
        .filter(
          (t) =>
            t.length >= 2 &&
            ![
              "gm",
              "kg",
              "ml",
              "pack",
              "the",
              "and",
              "for",
              "with",
              "tablets",
              "tablet",
              "capsules",
              "capsule",
              "strip",
              "strips",
              "pharmaceuticals",
              "pharmaceutical",
              "pharma",
              "pvt",
              "ltd",
            ].includes(t)
        );
      const nonBrandTokens = allTokens.filter((t) => !brandTokens.includes(t));
      const tokens = isOwner && nonBrandTokens.length > 0 ? nonBrandTokens : allTokens;

      const pricePattern = /(?:₹|Rs\.?\s*)[1-9]\d*/i;

      // Collect candidate product containers (structured selectors + fallback tight div cards)
      const selectors = [
        "[data-testid*='product']",
        "[data-component-type='s-search-result']",
        "a[href*='/prn/']",
        "a[href*='/p/']",
        "a[href*='/dp/']",
        "a[href*='/products/']",
        "[class*='ProductCard']",
        "[class*='product-card']",
        "[class*='plp-card']",
        "[class*='style__product']",
        ".card-wrapper",
        ".grid-view-item",
        ".product-item",
        "li.product",
        "li",
        "article",
        "div[role='button']",
      ];

      const seen = new Set<HTMLElement>();
      const candidates: HTMLElement[] = [];
      for (const sel of selectors) {
        document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
          if (seen.has(el)) return;
          const txt = el.innerText || "";
          if (txt.length >= 15 && txt.length <= 750 && pricePattern.test(txt)) {
            seen.add(el);
            candidates.push(el);
          }
        });
        if (candidates.length >= 30) break;
      }

      // Fallback for React/SPA grids (Blinkit, DMart, Zepto, Shopify) that use plain <div> cards
      if (candidates.length < 8) {
        document.querySelectorAll<HTMLElement>("div").forEach((el) => {
          if (seen.has(el) || candidates.length >= 60) return;
          const txt = el.innerText || "";
          if (txt.length >= 18 && txt.length <= 420 && pricePattern.test(txt) && txt.includes("\n")) {
            // Avoid huge wrapper containers that hold multiple product cards
            const rupeeCount = (txt.match(/(?:₹|Rs\.?\s*)[1-9]\d*/gi) || []).length;
            if (rupeeCount <= 4) {
              seen.add(el);
              candidates.push(el);
            }
          }
        });
      }

      // Extract numeric+unit key specs from original query (e.g. "120 tablets", "500g", "650mg", "1kg", "100ml")
      const specMatches = [
        ...specQuery
          .toLowerCase()
          .matchAll(/\b(\d+(?:\.\d+)?)\s*(tablets?|tabs?|capsules?|caps?|strips?|pcs?|gm|g|kg|ml|l|ltr|mg|mcg|s)\b/gi),
      ];
      const expectedSpecs = specMatches.map((m) => ({
        num: m[1],
        unit: m[2].toLowerCase().replace(/s$/, ""),
        raw: `${m[1]} ${m[2]}`,
      }));

      // Score candidates by strict whole-word query token overlap + exact pack/weight/power match bonus
      let bestCard: HTMLElement | null = null;
      let bestScore = 0;
      let bestLen = Infinity;

      for (const el of candidates) {
        const txt = (el.innerText || "").toLowerCase();
        if (/showing results for|price range|sort by|filter by/i.test(txt)) continue;
        const hits = tokens.filter((t) => {
          const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const re = /^\d+$/.test(t)
            ? new RegExp(`\\b${escaped}(?:\\s*(?:g|gm|gram|grams|kg|ml|l|mg|tablets?|tabs?))?\\b`, "i")
            : new RegExp(`\\b${escaped}\\b`, "i");
          return re.test(txt);
        }).length;
        let score = tokens.length > 0 ? hits / tokens.length : 0;
        // Bonus if exact requested pack size / weight / power is present in card text
        if (expectedSpecs.length > 0) {
          const specHits = expectedSpecs.filter((sp) =>
            new RegExp(`\\b${sp.num}\\s*(?:${sp.unit}s?|tab|tablets?|cap|capsules?)?\\b`, "i").test(txt)
          ).length;
          if (specHits === expectedSpecs.length) score += 0.35;
        }
        const minRequired = isOwner
          ? Math.max(1, Math.floor(tokens.length * 0.5))
          : Math.max(1, Math.ceil(tokens.length * 0.7));
        const hasCoreToken = tokens
          .slice(0, isOwner ? tokens.length : 2)
          .some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(txt));
        if (hasCoreToken && hits >= minRequired && (score > bestScore || (score === bestScore && txt.length < bestLen))) {
          bestScore = score;
          bestLen = txt.length;
          bestCard = el;
        }
      }

      // Single-product-page fallback for D2C owner portals (when search redirects directly to PDP)
      if (!bestCard && isOwner) {
        const pdp =
          document.querySelector<HTMLElement>(".product-single, .product-template, [id*='ProductSection'], main form[action*='/cart']") ||
          document.querySelector<HTMLElement>("main");
        if (pdp && pricePattern.test(pdp.innerText || "")) {
          const pdpText = (pdp.innerText || "").toLowerCase();
          const anyHit = tokens.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(pdpText));
          if (anyHit) bestCard = pdp;
        }
      }

      if (!bestCard) {
        return { status: "not_found" as const, reason: "No exact matching product card rendered" };
      }

      const cardText = (bestCard.innerText || "").replace(/₹\s*[\d,.]+\s*\n+\s*OFF\b/gi, "");
      const lines = cardText
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);

      // Extract all valid product prices cleanly (skip unit prices, savings/off lines, delivery fees, cashback)
      const validPrices: number[] = [];

      // Prefer Amazon's explicit .a-price .a-offscreen elements when present
      const amazonSellEl = bestCard.querySelector<HTMLElement>(".a-price:not([data-a-strike='true']) .a-offscreen");
      const amazonMrpEl = bestCard.querySelector<HTMLElement>(".a-price[data-a-strike='true'] .a-offscreen");
      if (amazonSellEl) {
        const p = Math.round(parseFloat((amazonSellEl.innerText || amazonSellEl.textContent || "").replace(/[^0-9.]/g, "")));
        if (p > 0 && p < 200000) validPrices.push(p);
      }
      if (amazonMrpEl) {
        const m = Math.round(parseFloat((amazonMrpEl.innerText || amazonMrpEl.textContent || "").replace(/[^0-9.]/g, "")));
        if (m > 0 && m < 200000) validPrices.push(m);
      }

      if (validPrices.length === 0) {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const nextLine = lines[i + 1] || "";
          if (/delivery|shipping|free above|min order|cashback|\boff\b|^\s*save\b|per\s+(?:count|tab|unit|g|ml)/i.test(line)) continue;
          if (/^\s*(?:off\b|\/|per\b)/i.test(nextLine)) continue;
          // Strip unit price segments like "(₹45/100 g)" or "₹0.63 / 1 g"
          const cleanedLine = line.replace(/\(?\s*(?:₹|Rs\.?\s*)[\d,]+(?:\.\d+)?\s*\/\s*[^)\n]+/gi, "");
          const matches = [...cleanedLine.matchAll(/(?:₹|Rs\.?\s*)([\d,]+(?:\.\d{1,2})?)/gi)];
          for (const m of matches) {
            const num = Math.round(parseFloat(m[1].replace(/,/g, "")));
            if (num > 0 && num < 200000) validPrices.push(num);
          }
        }
      }

      if (validPrices.length === 0) {
        return { status: "not_found" as const, reason: "No valid ₹ selling price found" };
      }

      const mrp = Math.max(...validPrices);
      // Filter out unit-price / coupon artifacts (< 15% of MRP when MRP > 50)
      const sanePrices = validPrices.filter((p) => mrp <= 50 || p >= mrp * 0.15);
      const sellingPrice = sanePrices.length > 0 ? Math.min(...sanePrices) : mrp;

      // Pick first descriptive line as title (prefer full h2 or main product anchor)
      const h2Title = bestCard.querySelector<HTMLElement>("h2, h3, a[href]")?.innerText?.replace(/\s+/g, " ").trim();
      const titleLine =
        (h2Title && h2Title.length >= 6 && !/^₹|^\d+\s*%/.test(h2Title) ? h2Title : null) ||
        lines.find(
          (l) =>
            l.length >= 6 &&
            !/^₹|^add$|^buy|^save|\d+%\s*off|^m\.?r\.?p|^sponsored$/i.test(l) &&
            tokens.some((t) => l.toLowerCase().includes(t))
        ) ||
        lines[0];

      // Extract live delivery fee if shown on the card (e.g. "₹60 delivery", "FREE delivery")
      let deliveryFee: number | undefined;
      if (/\bfree\s+delivery\b/i.test(cardText)) {
        deliveryFee = 0;
      } else {
        const delMatch =
          cardText.match(/(?:₹|Rs\.?)\s*(\d+)\s*(?:delivery|shipping)/i) ||
          cardText.match(/(?:delivery|shipping)[^₹\n]{0,20}(?:₹|Rs\.?)\s*(\d+)/i);
        if (delMatch) {
          deliveryFee = Math.round(parseFloat(delMatch[1]));
        }
      }

      // Pick offer/scheme line if present
      const offerLine = lines.find((l) =>
        /(\d+%\s*off|save\s*₹|deal|bogo|buy \d|combo|super saver|bank offer)/i.test(l)
      );

      const hasAddButton = /\b(?:add to cart|add|buy now)\b/i.test(cardText);
      const outOfStock =
        !hasAddButton &&
        /\b(?:out of stock|currently unavailable|sold out|notify me)\b/i.test(cardText);

      const imgs = Array.from(bestCard.querySelectorAll<HTMLImageElement>("img"));
      const validImg = imgs.find((img) => {
        const src = img.currentSrc || img.src || img.getAttribute("data-src") || "";
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        return (
          src &&
          /^https?:\/\//i.test(src) &&
          !/placeholder|spinner|loading|1x1|pixel|logo|icon|favicon|sprite|badge|avatar|banner|default[-_]?img|no[-_]?image|apollo247.*svg/i.test(src) &&
          (w === 0 || (w >= 40 && h >= 40))
        );
      });
      const imageUrl = validImg
        ? validImg.currentSrc || validImg.src || validImg.getAttribute("data-src") || undefined
        : undefined;

      // Check if matched card's pack size / weight / power differs from requested spec
      let specMismatch = false;
      let specNote: string | undefined;
      if (expectedSpecs.length > 0) {
        const headingText = (h2Title || titleLine || "").toLowerCase();
        const fullTextLower = cardText.toLowerCase();
        const specRe = /\b(\d+(?:\.\d+)?)\s*(tablets?|tabs?|capsules?|caps?|strips?|pcs?|gm|g|kg|ml|l|ltr|mg|mcg|s)\b/gi;
        const headingSpecs = [...headingText.matchAll(specRe)].map((m) => `${m[1]} ${m[2]}`);
        const cardSpecs = [...fullTextLower.matchAll(specRe)].map((m) => `${m[1]} ${m[2]}`);
        const specsToCheck = headingSpecs.length > 0 ? headingSpecs : cardSpecs;
        const textToVerify = headingSpecs.length > 0 ? headingText : fullTextLower;

        for (const exp of expectedSpecs) {
          const hasExact = new RegExp(`\\b${exp.num}\\s*(?:${exp.unit}s?|tab|cap)?\\b`, "i").test(textToVerify);
          if (!hasExact && specsToCheck.length > 0) {
            const foundSpec = specsToCheck[0];
            if (foundSpec.toLowerCase() !== exp.raw.toLowerCase()) {
              specMismatch = true;
              specNote = `${foundSpec} vs ${exp.raw}`;
              break;
            }
          }
        }
      }

      return {
        status: "ok" as const,
        price: sellingPrice,
        mrp,
        deliveryFee,
        title: titleLine?.slice(0, 90),
        imageUrl,
        offerText: offerLine?.slice(0, 70),
        inStock: !outOfStock,
        specMismatch,
        specNote,
      };
    },
    { rawQuery: effectiveQuery, specQuery: fullSpecQuery || query, isOwner: isOwnerPortal, brandName: ownerBrand }
  );

    return { platformId: target.id, ...extracted };
  } catch (err) {
    return {
      platformId: target.id,
      status: "error",
      reason: err instanceof Error ? err.message.slice(0, 80) : "Navigation failed",
    };
  } finally {
    await page.close().catch(() => {});
  }
}

function buildShortCoreQuery(rawQuery: string): string {
  const cleaned = rawQuery
    .replace(/,.*$/, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:pharmaceuticals?|pharma|pvt|ltd|tablets?|capsules?|strips?|pack|green|white|red|blue|ml|gm|kg)\b/gi, " ")
    .replace(/[-–|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter((w) => !/^\d+$/.test(w));
  return words.slice(0, 3).join(" ").trim();
}

export async function POST(req: NextRequest) {
  if (process.env.VERCEL) {
    return NextResponse.json({
      supported: false,
      reason:
        "Local browser scraping only runs when WiseShopper is running on your own PC (npm run dev). Cloud/Vercel servers cannot run local Chrome or bypass portal WAFs.",
    });
  }

  let body: { query?: string; pincode?: string; platforms?: ScrapeTarget[]; stream?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const query = (body.query || "").trim();
  const platforms = Array.isArray(body.platforms) ? body.platforms : [];
  if (!query || platforms.length === 0) {
    return NextResponse.json({ error: "Missing query or platforms" }, { status: 400 });
  }

  const browser = await launchLocalBrowser();
  if (!browser) {
    return NextResponse.json({
      supported: false,
      reason:
        "Could not find Chrome or Microsoft Edge installed on this machine for local live scraping.",
    });
  }

  const coords = PINCODE_COORDS[body.pincode || "411017"] || PINCODE_COORDS["411017"];

  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      viewport: { width: 1366, height: 850 },
      geolocation: coords,
      permissions: ["geolocation"],
      locale: "en-IN",
    });

    const shortQuery = buildShortCoreQuery(query);
    const encodedRaw = encodeURIComponent(query);
    const encodedShort = encodeURIComponent(shortQuery);

    const scrapeWithFallback = async (target: ScrapeTarget): Promise<ScrapedPlatformResult> => {
      const first = await scrapeSingleTab(context, target, query, query);
      if (first.status === "not_found" && shortQuery && shortQuery.toLowerCase() !== query.toLowerCase()) {
        const fallbackUrl = target.searchUrl.includes(encodedRaw)
          ? target.searchUrl.replace(encodedRaw, encodedShort)
          : target.searchUrl;
        if (fallbackUrl !== target.searchUrl) {
          return scrapeSingleTab(context, { ...target, searchUrl: fallbackUrl }, shortQuery, query);
        }
      }
      return first;
    };

    if (body.stream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          try {
            for (let i = 0; i < platforms.length; i += 4) {
              const batch = platforms.slice(i, i + 4);
              await Promise.all(
                batch.map(async (target) => {
                  const res = await scrapeWithFallback(target);
                  controller.enqueue(encoder.encode(JSON.stringify(res) + "\n"));
                })
              );
            }
          } finally {
            await context.close().catch(() => {});
            await browser.close().catch(() => {});
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      });
    }

    const results: ScrapedPlatformResult[] = [];
    // Run in batches of 3 tabs at a time and close each tab right after reading
    for (let i = 0; i < platforms.length; i += 3) {
      const batch = platforms.slice(i, i + 3);
      const batchResults = await Promise.all(batch.map(scrapeWithFallback));
      results.push(...batchResults);
    }

    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    return NextResponse.json({ supported: true, results });
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}
