// app/api/local-order-sync/route.ts
// Opens a visible Chrome/Edge window with a persistent local profile so the user can
// sign in to Amazon / Flipkart / DMart once (with OTP/2FA) and auto-extract their order history.

import { NextRequest, NextResponse } from "next/server";
import os from "os";
import path from "path";
import type { ExtractedOrderItem, OrderPlatform } from "@/app/api/platform-orders/route";
import { guessCategory, PLATFORM_DISPLAY } from "@/app/api/platform-orders/route";

export const dynamic = "force-dynamic";

const ORDER_URLS: Record<OrderPlatform, string> = {
  amazon: "https://www.amazon.in/your-orders/orders",
  flipkart: "https://www.flipkart.com/account/orders",
  dmart: "https://www.dmart.in/orders",
  medplus: "https://www.medplusmart.com/ordersHistory",
  davaindia: "https://www.davaindia.com/me/orders",
};

async function launchPersistentBrowser() {
  const { chromium } = await import("playwright-core");
  const profileDir = path.join(os.tmpdir(), "wiseshopper-order-sync-profile");

  for (const channel of ["chrome", "msedge"] as const) {
    try {
      const context = await chromium.launchPersistentContext(profileDir, {
        channel,
        headless: false,
        viewport: { width: 1200, height: 820 },
        args: ["--disable-blink-features=AutomationControlled"],
      });
      return context;
    } catch {
      // Try next browser channel
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return NextResponse.json({
      supported: false,
      error: "Local browser sync is only available when running WiseShopper locally on your PC.",
      items: [],
    });
  }

  let body: {
    platform?: OrderPlatform;
    maxPages?: number;
    sinceDate?: string;
    knownOrderIds?: string[];
  } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const maxPages = Math.min(10, Math.max(1, Number(body.maxPages) || 5));
  const sinceDate = (body.sinceDate || "").slice(0, 10);
  const knownIdSet = new Set((body.knownOrderIds || []).map((id) => String(id).trim()));

  const platform: OrderPlatform =
    body.platform === "flipkart" ||
    body.platform === "dmart" ||
    body.platform === "medplus" ||
    body.platform === "davaindia"
      ? body.platform
      : "amazon";

  const context = await launchPersistentBrowser();
  if (!context) {
    return NextResponse.json({
      supported: false,
      error: "Chrome or Microsoft Edge not found on this PC. Use Copy-Paste, CSV, or Screenshot instead.",
      items: [],
    });
  }

  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(ORDER_URLS[platform], { waitUntil: "domcontentloaded", timeout: 25000 });

    // Wait up to 120 seconds for the user to finish login (if needed) and for order items to render
    const deadline = Date.now() + 120_000;
    let ready = false;

    while (Date.now() < deadline) {
      if (page.isClosed()) {
        return NextResponse.json({
          supported: true,
          cancelled: true,
          error: "Browser window was closed before orders were extracted.",
          items: [],
        });
      }

      const state = await page
        .evaluate((plat: string) => {
          const w = window as unknown as { __wsExtractNow?: boolean };
          if (!document.getElementById("ws-extract-btn") && document.body) {
            const btn = document.createElement("button");
            btn.id = "ws-extract-btn";
            btn.textContent = "✅ WiseShopper: Extract Orders Now";
            Object.assign(btn.style, {
              position: "fixed",
              top: "14px",
              right: "14px",
              zIndex: "2147483647",
              padding: "10px 16px",
              borderRadius: "10px",
              border: "none",
              background: "#16a34a",
              color: "#ffffff",
              fontWeight: "700",
              fontSize: "13px",
              cursor: "pointer",
              boxShadow: "0 4px 16px rgba(0,0,0,0.35)",
            });
            btn.onclick = () => {
              w.__wsExtractNow = true;
              btn.textContent = "⏳ Extracting...";
            };
            document.body.appendChild(btn);
          }

          if (w.__wsExtractNow) return { ready: true };

          const url = window.location.href.toLowerCase();
          const text = document.body?.innerText || "";
          const hasLoginInput = Array.from(
            document.querySelectorAll(
              "input[type='password'], input[placeholder*='OTP' i], input[placeholder*='mobile number' i]"
            )
          ).some((el) => {
            const h = el as HTMLElement;
            const rect = h.getBoundingClientRect();
            return h.offsetParent !== null && rect.width > 0 && rect.height > 0;
          });
          const isLoginPage =
            url.includes("/ap/signin") ||
            url.includes("/ap/mfa") ||
            url.includes("/login") ||
            hasLoginInput;

          if (isLoginPage) return { ready: false };

          if (plat === "amazon") {
            const hasOrders =
              document.querySelectorAll(".order-card, .js-order-card, [data-component='orderCard']").length > 0 ||
              (/ORDER\s+PLACED/i.test(text) && /(?:₹|Rs\.?)\s*\d+/.test(text));
            return { ready: hasOrders };
          }
          if (plat === "flipkart") {
            const hasOrders =
              /\bOD\d{12,22}\b/.test(text) ||
              (/Delivered/i.test(text) && /(?:₹|Rs\.?)\s*\d+/.test(text));
            return { ready: hasOrders };
          }
          // For MedPlus, DavaIndia, DMart: if on an Orders URL and not on login, allow extraction once content settles
          const onOrdersUrl = /order|purchase/i.test(url);
          if (onOrdersUrl && text.length > 120) {
            return { ready: true };
          }
          return { ready: false };
        }, platform)
        .catch(() => ({ ready: false }));

      if (state.ready) {
        ready = true;
        // Give SPA a moment to finish rendering all order cards
        await page.waitForTimeout(1800);
        break;
      }

      await page.waitForTimeout(1200);
    }

    if (!ready) {
      await context.close().catch(() => {});
      return NextResponse.json({
        supported: true,
        error: "Timed out waiting for orders to load. Please try again or use Copy-Paste.",
        items: [],
      });
    }

    // Extract order items across multiple pages / infinite scroll
    const allStructured: Array<{
      item: string;
      price: number;
      date: string;
      orderId?: string;
      specification?: string;
    }> = [];
    const globalSeen = new Set<string>();
    const fallbackChunks: string[] = [];

    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      // Auto-scroll and click Load More / Show More (including inner scroll containers)
      if (platform !== "amazon") {
        for (let s = 0; s < 6; s++) {
          await page
            .evaluate(() => {
              window.scrollTo(0, document.body.scrollHeight);
              document.querySelectorAll("main, [class*='scroll' i], [class*='list' i]").forEach((el) => {
                if (el.scrollHeight > el.clientHeight) {
                  el.scrollTop = el.scrollHeight;
                }
              });
            })
            .catch(() => {});
          await page.waitForTimeout(800);
          const loadMore = page
            .locator("button:has-text('Show more'), button:has-text('Load more'), button:has-text('View more'), a:has-text('Load more')")
            .first();
          if (await loadMore.isVisible({ timeout: 400 }).catch(() => false)) {
            await loadMore.click().catch(() => {});
            await page.waitForTimeout(1100);
          }
        }
      }

      // Auto-expand order detail accordions/buttons on MedPlus & DavaIndia before reading DOM
      if (platform === "medplus" || platform === "davaindia") {
        await page
          .evaluate(() => {
            const btns = Array.from(
              document.querySelectorAll("button, a")
            ).filter((el) =>
              /^(view\s*details?|order\s*details?|show\s*items?|view\s*items?|more\s*details?)$/i.test(
                (el.textContent || "").trim()
              )
            );
            btns.slice(0, 12).forEach((b) => {
              try {
                (b as HTMLElement).click();
              } catch {}
            });
          })
          .catch(() => {});
        await page.waitForTimeout(1200);
      }

      if (platform === "davaindia") {
        const orderLinks = await page
          .evaluate(() => {
            const links = Array.from(
              document.querySelectorAll(
                "a[href*='view-order'], .woocommerce-orders-table__cell-order-number a, .woocommerce-orders-table__cell-order-actions a"
              )
            )
              .map((a) => (a as HTMLAnchorElement).href)
              .filter((href) => href && href.includes("order"));
            return Array.from(new Set(links)).slice(0, 20);
          })
          .catch(() => [] as string[]);

        if (orderLinks.length > 0) {
          const detailItems = await page
            .evaluate(async (urls: string[]) => {
              const extracted: Array<{
                item: string;
                price: number;
                date: string;
                orderId?: string;
                specification?: string;
              }> = [];

              for (const url of urls) {
                try {
                  const resp = await fetch(url, { credentials: "include" });
                  if (!resp.ok) continue;
                  const html = await resp.text();
                  const doc = new DOMParser().parseFromString(html, "text/html");

                  const orderId =
                    doc.querySelector(".order-number")?.textContent?.replace(/[^0-9A-Za-z-]/g, "").trim() ||
                    url.match(/view-order\/(\d+)/)?.[1];
                  const date =
                    doc.querySelector(".order-date, time")?.textContent?.trim() || "";

                  const rows = Array.from(
                    doc.querySelectorAll(
                      ".woocommerce-table--order-details tbody tr, .order_item"
                    )
                  );
                  for (const row of rows) {
                    const nameEl = row.querySelector(
                      ".woocommerce-table__product-name a, .product-name a, .woocommerce-table__product-name, .product-name"
                    );
                    let name = (nameEl?.textContent || "").replace(/\s+/g, " ").trim();
                    name = name.replace(/\s*×\s*\d+\s*$/, "").trim();
                    if (!name || name.length < 3) continue;

                    const totalText =
                      row.querySelector(".woocommerce-table__product-total, .product-total")
                        ?.textContent || "";
                    const priceMatch = totalText.match(/([\d,]+(?:\.\d{1,2})?)/);
                    const price = priceMatch
                      ? Math.round(parseFloat(priceMatch[1].replace(/,/g, "")))
                      : 0;

                    extracted.push({
                      item: name,
                      price,
                      date,
                      orderId,
                      specification: "DavaIndia Order",
                    });
                  }
                } catch {
                  // Ignore single order fetch failure
                }
              }
              return extracted;
            }, orderLinks)
            .catch(() => []);

          for (const r of detailItems) {
            const key = `${r.orderId || r.date}::${r.item.toLowerCase()}`;
            if (!globalSeen.has(key)) {
              globalSeen.add(key);
              allStructured.push(r);
            }
          }
        }
      }

      const pageData = await page.evaluate((plat: string) => {
        const results: Array<{
          item: string;
          price: number;
          date: string;
          orderId?: string;
          specification?: string;
        }> = [];

        if (plat === "amazon") {
          const cards = Array.from(
            document.querySelectorAll(".order-card, .js-order-card, [data-component='orderCard']")
          );
          for (const card of cards) {
            const cardText = (card as HTMLElement).innerText || "";
            const orderIdMatch = cardText.match(/(\d{3}-\d{7}-\d{7})/);
            const orderId = orderIdMatch?.[1];
            const dateMatch = cardText.match(
              /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})/i
            );
            const date = dateMatch?.[1] || "";
            const priceMatch = cardText.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
            const cardPrice = priceMatch ? Math.round(parseFloat(priceMatch[1].replace(/,/g, ""))) : 0;

            const titleLinks = Array.from(
              card.querySelectorAll("a[href*='/dp/'], a[href*='/gp/product/'], .yohtmlc-product-title")
            );
            for (const link of titleLinks) {
              const title = (link.textContent || "").replace(/\s+/g, " ").trim();
              if (title.length < 4) continue;
              results.push({
                item: title,
                price: cardPrice,
                date,
                orderId,
                specification: "Amazon Order",
              });
            }
          }
        } else if (plat === "flipkart") {
          const anchors = Array.from(
            document.querySelectorAll("a[href*='/order_details'], a[href*='order_id=']")
          );
          for (const a of anchors) {
            const txt = (a as HTMLElement).innerText || "";
            if (!/(?:₹|Rs\.?)\s*\d+/.test(txt)) continue;
            const lines = txt
              .split(/\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            const title = lines.find(
              (l) =>
                l.length >= 6 &&
                !/^(Delivered|Cancelled|Returned|₹|Rs\.?|OD\d+|Color:|Size:|Seller:)/i.test(l)
            );
            if (!title) continue;
            const priceMatch = txt.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
            const price = priceMatch ? Math.round(parseFloat(priceMatch[1].replace(/,/g, ""))) : 0;
            const href = (a as HTMLAnchorElement).href || "";
            const oidMatch = href.match(/order_id=([^&]+)/) || txt.match(/\b(OD\d{12,22})\b/);
            const dateMatch = txt.match(
              /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})/i
            );
            results.push({
              item: title,
              price,
              date: dateMatch?.[1] || "",
              orderId: oidMatch?.[1],
              specification: "Flipkart Order",
            });
          }
        } else if (plat === "medplus" || plat === "davaindia") {
          const cards = Array.from(
            document.querySelectorAll("[class*='order' i], table tbody tr, .card, [class*='Order' i]")
          ).filter((el) => /(?:₹|Rs\.?|INR)\s*\d+/i.test((el as HTMLElement).innerText || ""));

          for (const card of cards) {
            const txt = (card as HTMLElement).innerText || "";
            if (txt.length < 10 || txt.length > 4000) continue;
            const oidMatch = txt.match(/(?:Order\s*(?:ID|#|No\.?)[:\s#]*)([A-Z0-9-]{4,})/i);
            const dateMatch = txt.match(
              /(\d{1,2}[-\/\s](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{1,2})[-\/\s]\d{2,4}|\d{4}-\d{2}-\d{2})/i
            );
            const priceMatch = txt.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
            const cardPrice = priceMatch ? Math.round(parseFloat(priceMatch[1].replace(/,/g, ""))) : 0;

            const prodLinks = Array.from(
              card.querySelectorAll(
                "a[href*='/product'], a[href*='/medicine'], [class*='product' i] [class*='name' i], [class*='itemName' i], [class*='medicine' i]"
              )
            );
            if (prodLinks.length > 0) {
              for (const pl of prodLinks) {
                const name = (pl.textContent || "").replace(/\s+/g, " ").trim();
                if (name.length < 3) continue;
                results.push({
                  item: name,
                  price: cardPrice,
                  date: dateMatch?.[1] || "",
                  orderId: oidMatch?.[1],
                  specification: plat === "medplus" ? "MedPlus Order" : "DavaIndia Order",
                });
              }
            } else {
              const lines = txt.split(/\n/).map((l) => l.trim()).filter(Boolean);
              const candidate = lines.find(
                (l) =>
                  l.length >= 4 &&
                  l.length <= 140 &&
                  /[a-zA-Z]{3,}/.test(l) &&
                  !/^(order|date|status|total|amount|delivered|completed|cancelled|pending|view|reorder|invoice|₹|rs\.?)/i.test(l)
              );
              if (candidate && cardPrice > 0) {
                results.push({
                  item: candidate,
                  price: cardPrice,
                  date: dateMatch?.[1] || "",
                  orderId: oidMatch?.[1],
                  specification: plat === "medplus" ? "MedPlus Order" : "DavaIndia Order",
                });
              }
            }
          }
        }

        return {
          structured: results,
          bodyText: results.length === 0 ? (document.body?.innerText || "").slice(0, 25000) : "",
        };
      }, platform);

      let newOnThisPage = 0;
      const pageItemsBefore = allStructured.length;

      for (const r of pageData.structured) {
        const key = `${r.orderId || r.date}::${r.item.toLowerCase()}`;
        if (r.orderId && knownIdSet.has(r.orderId)) continue;
        const isoDate =
          r.date && !Number.isNaN(Date.parse(r.date))
            ? new Date(Date.parse(r.date)).toISOString().slice(0, 10)
            : "";
        if (sinceDate && isoDate && isoDate < sinceDate) continue;

        if (!globalSeen.has(key)) {
          globalSeen.add(key);
          allStructured.push(r);
          newOnThisPage++;
        }
      }
      if (pageData.bodyText) {
        fallbackChunks.push(pageData.bodyText);
      }

      // Incremental stop: if we already have a checkpoint and this page yielded 0 new orders, stop paginating
      if ((sinceDate || knownIdSet.size > 0) && pageData.structured.length > 0 && newOnThisPage === 0 && pageItemsBefore >= 0) {
        break;
      }

      if (pageIdx + 1 >= maxPages) break;

      // Try clicking Next page for paginated sites (Amazon, DavaIndia WooCommerce, MedPlus)
      const nextBtn = page
        .locator(".a-pagination .a-last:not(.a-disabled) a, a.woocommerce-button--next, a[rel='next'], button:has-text('Next')")
        .first();
      const hasNext = await nextBtn.isVisible({ timeout: 800 }).catch(() => false);
      if (!hasNext) break;

      await nextBtn.click().catch(() => {});
      await page.waitForTimeout(1800);
    }

    await context.close().catch(() => {});

    if (allStructured.length > 0) {
      const items: ExtractedOrderItem[] = allStructured.map((r) => {
        const mrp = r.price > 0 ? Math.round(r.price * 1.1) : 0;
        const parsedDate =
          r.date && !Number.isNaN(Date.parse(r.date))
            ? new Date(Date.parse(r.date)).toISOString().slice(0, 10)
            : new Date().toISOString().slice(0, 10);
        return {
          item: r.item.slice(0, 160),
          specification: r.specification || `${PLATFORM_DISPLAY[platform]} Order`,
          price: r.price,
          mrp,
          savings: Math.max(0, mrp - r.price),
          date: parsedDate,
          orderId: r.orderId,
          category: guessCategory(r.item),
          quantity: 1,
          platform: PLATFORM_DISPLAY[platform],
        };
      });
      return NextResponse.json({ supported: true, items, count: items.length });
    }

    return NextResponse.json({
      supported: true,
      fallbackText: fallbackChunks.join("\n---\n").slice(0, 60000),
      items: [],
      count: 0,
    });
  } catch (error) {
    await context.close().catch(() => {});
    console.error("[api/local-order-sync] error:", error);
    return NextResponse.json({
      supported: true,
      error: "Failed to sync orders from browser. Try Copy-Paste or CSV instead.",
      items: [],
    });
  }
}
