// app/api/platform-orders/route.ts
// Parses historical orders from Amazon, Flipkart, and DMart Ready
// Supports: JSON, pasted order-page text (Ctrl+A -> Ctrl+C), official CSVs, and receipt screenshots

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

export type OrderPlatform = "amazon" | "flipkart" | "dmart" | "medplus" | "davaindia";

export interface ExtractedOrderItem {
  item: string;
  specification: string;
  price: number;
  mrp: number;
  savings: number;
  date: string;
  orderId?: string;
  category: string;
  quantity?: number;
  platform: string;
}

export const PLATFORM_DISPLAY: Record<OrderPlatform, string> = {
  amazon: "Amazon",
  flipkart: "Flipkart",
  dmart: "DMart Ready",
  medplus: "MedPlus",
  davaindia: "DavaIndia",
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      platform = "amazon",
      mode = "text",
      content = "",
      mimeType = "image/jpeg",
    } = body as {
      platform?: OrderPlatform;
      mode?: "text" | "json" | "image";
      content?: unknown;
      mimeType?: string;
    };

    const normPlatform: OrderPlatform =
      platform === "flipkart" ||
      platform === "dmart" ||
      platform === "medplus" ||
      platform === "davaindia"
        ? platform
        : "amazon";

    if (!content || (typeof content === "string" && !content.trim())) {
      return NextResponse.json({ error: "No order data provided" }, { status: 400 });
    }

    if (mode === "json") {
      const items = parseOrderJson(content, normPlatform);
      return NextResponse.json({ items, source: "json", count: items.length });
    }

    if (mode === "image") {
      const items = await extractFromImage(String(content), mimeType, normPlatform);
      return NextResponse.json({ items, source: "vision", count: items.length });
    }

    const trimmed = String(content).trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const items = parseOrderJson(trimmed, normPlatform);
        if (items.length > 0) {
          return NextResponse.json({ items, source: "json", count: items.length });
        }
      } catch {
        // Fall through to text parsing
      }
    }

    // Try deterministic platform-specific parser first (fast & zero-latency)
    const deterministicItems = parseOrderTextDeterministic(trimmed, normPlatform);
    if (deterministicItems.length > 0) {
      return NextResponse.json({
        items: deterministicItems,
        source: "parser",
        count: deterministicItems.length,
      });
    }

    // Fallback to Gemini if available and text is unstructured
    if (GEMINI_API_KEY && GEMINI_API_KEY !== "your_gemini_api_key_here") {
      try {
        const aiItems = await extractTextWithGemini(trimmed, normPlatform);
        if (aiItems.length > 0) {
          return NextResponse.json({ items: aiItems, source: "gemini", count: aiItems.length });
        }
      } catch (err) {
        console.warn("[api/platform-orders] Gemini text parse failed:", err);
      }
    }

    return NextResponse.json({
      items: [],
      source: "parser",
      count: 0,
    });
  } catch (error) {
    console.error("[api/platform-orders] error:", error);
    return NextResponse.json(
      { error: "Failed to parse orders", items: [] },
      { status: 500 }
    );
  }
}

export function guessCategory(name: string): string {
  const lq = name.toLowerCase();
  if (/(tablet|capsule|syrup|dolo|paracetamol|medicine|bandage|ointment|gel|vitamin|supplement)/.test(lq)) {
    return "medicines";
  }
  if (/(surf|detergent|vim|harpic|lizol|cleaner|mop|scrub|tissue|napkin|bulb|battery|extension)/.test(lq)) {
    return "household";
  }
  if (/(shampoo|soap|toothpaste|colgate|cream|lotion|face wash|deodorant|hair oil|trimmer|razor)/.test(lq)) {
    return "personal_care";
  }
  if (/(headphone|earbud|airdopes|mouse|keyboard|cable|charger|phone|laptop|watch|speaker|usb|ssd|tv)/.test(lq)) {
    return "electronics";
  }
  return "grocery";
}

function normalizeDateString(raw?: string): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const cleaned = raw.trim();
  const isoMatch = cleaned.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  const parsed = Date.parse(cleaned);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return cleaned.slice(0, 16);
}

function normalizeItem(
  raw: Partial<ExtractedOrderItem>,
  platform: OrderPlatform
): ExtractedOrderItem | null {
  const name = (raw.item || "").toString().replace(/\s+/g, " ").trim();
  if (!name || name.length < 3) return null;

  const price = Math.max(0, Math.round(Number(raw.price) || 0));
  const mrpRaw = Math.round(Number(raw.mrp) || 0);
  const mrp = mrpRaw >= price && mrpRaw > 0 ? mrpRaw : price > 0 ? Math.round(price * 1.1) : 0;
  const savings = Math.max(0, mrp - price);

  return {
    item: name.slice(0, 160),
    specification: (raw.specification || "").toString().trim() || `${PLATFORM_DISPLAY[platform]} Order`,
    price,
    mrp,
    savings,
    date: normalizeDateString(raw.date),
    orderId: raw.orderId ? String(raw.orderId).trim() : undefined,
    category: raw.category || guessCategory(name),
    quantity: Number(raw.quantity) || 1,
    platform: raw.platform || PLATFORM_DISPLAY[platform],
  };
}

function parseOrderJson(input: unknown, platform: OrderPlatform): ExtractedOrderItem[] {
  const parsed = typeof input === "string" ? JSON.parse(input) : input;
  const results: ExtractedOrderItem[] = [];

  const pushEntry = (
    entry: Record<string, unknown>,
    fallbackDate?: string,
    fallbackOrderId?: string
  ) => {
    const itemName =
      (entry.item as string) ||
      (entry.name as string) ||
      (entry.productName as string) ||
      (entry["Product Name"] as string) ||
      (entry.title as string) ||
      (entry.description as string) ||
      "";
    const price = Number(
      entry.price ??
        entry.sellingPrice ??
        entry.salePrice ??
        entry.total ??
        entry["Total Owed"] ??
        entry["Unit Price"] ??
        0
    );
    const mrp = Number(entry.mrp ?? entry.listPrice ?? entry.actualPrice ?? 0);
    const date = String(
      entry.date ??
        entry.orderDate ??
        entry["Order Date"] ??
        entry.createdAt ??
        fallbackDate ??
        new Date().toISOString().slice(0, 10)
    );
    const orderId = String(
      entry.orderId ?? entry.orderNumber ?? entry["Order ID"] ?? fallbackOrderId ?? ""
    );

    const normalized = normalizeItem(
      {
        item: itemName,
        specification: String(entry.specification ?? entry.variant ?? entry.packSize ?? entry.uom ?? ""),
        price,
        mrp,
        date,
        orderId: orderId || undefined,
        quantity: Number(entry.quantity ?? entry.qty ?? entry.Quantity ?? 1),
        category: entry.category as string | undefined,
        platform: (entry.platform as string) || PLATFORM_DISPLAY[platform],
      },
      platform
    );
    if (normalized) results.push(normalized);
  };

  if (Array.isArray(parsed)) {
    for (const el of parsed) {
      if (el && typeof el === "object") {
        const obj = el as Record<string, unknown>;
        if (Array.isArray(obj.items)) {
          const orderDate = String(obj.orderDate ?? obj.date ?? "");
          const orderId = String(obj.orderId ?? obj.orderNumber ?? "");
          for (const sub of obj.items) {
            if (sub && typeof sub === "object") {
              pushEntry(sub as Record<string, unknown>, orderDate, orderId);
            }
          }
        } else {
          pushEntry(obj);
        }
      }
    }
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const list = (obj.items || obj.orders || obj.data) as unknown[];
    if (Array.isArray(list)) {
      return parseOrderJson(list, platform);
    }
    pushEntry(obj);
  }

  return results;
}

function parseOrderTextDeterministic(text: string, platform: OrderPlatform): ExtractedOrderItem[] {
  if (platform === "amazon") return parseAmazonText(text);
  if (platform === "flipkart") return parseFlipkartText(text);
  return parseGenericOrderText(text, platform);
}

function parseAmazonText(text: string): ExtractedOrderItem[] {
  const results: ExtractedOrderItem[] = [];
  const seen = new Set<string>();

  // Split by ORDER PLACED or --- blocks
  const blocks = text.split(/(?=ORDER\s+PLACED)|\n---+\n/i).filter((b) => b.trim().length > 15);
  const chunks = blocks.length > 0 ? blocks : [text];

  const noiseRe =
    /^(ORDER\s+PLACED|TOTAL|SHIP\s+TO|ORDER\s*#|View\s+order|Invoice|Buy\s+it\s+again|View\s+your\s+item|Track\s+package|Leave\s+seller|Write\s+a\s+product|Archive\s+order|Return|Delivered|Arriving|Refund|Get\s+product\s+support|Ask\s+Product|Sold\s+by|Return\s+window|Qty:|₹|Rs\.?)/i;

  for (const chunk of chunks) {
    const lines = chunk
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const orderIdMatch = chunk.match(/(?:ORDER\s*#\s*|Order\s+ID[:\s]*)(\d{3}-\d{7}-\d{7})/i);
    const orderId = orderIdMatch?.[1];

    const dateMatch = chunk.match(
      /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4}-\d{2}-\d{2})/i
    );
    const date = normalizeDateString(dateMatch?.[1]);

    const priceMatch = chunk.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const blockPrice = priceMatch ? Math.round(parseFloat(priceMatch[1].replace(/,/g, ""))) : 0;

    // Look for product title lines inside the order block
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (noiseRe.test(line)) continue;
      if (line.length < 8 || line.length > 180) continue;
      if (/^\d{1,2}\s+[A-Za-z]+\s+\d{4}$/.test(line)) continue;
      if (/^\d{3}-\d{7}-\d{7}$/.test(line)) continue;
      if (/^[\d,.\s₹RsINR]+$/i.test(line)) continue;
      if (/^(Your Orders|Orders|Search all orders|Digital Orders|Not Yet Shipped|Cancelled Orders|Buy Again)/i.test(line)) continue;

      // Check if a nearby line has a specific item price
      const nearby = lines.slice(i, Math.min(i + 4, lines.length)).join(" ");
      const itemPriceMatch = nearby.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
      const price = itemPriceMatch
        ? Math.round(parseFloat(itemPriceMatch[1].replace(/,/g, "")))
        : blockPrice;

      if (price <= 0 && !orderId) continue;

      const dedupe = `${orderId || date}::${line.toLowerCase()}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const item = normalizeItem(
        {
          item: line,
          price,
          date,
          orderId,
        },
        "amazon"
      );
      if (item) results.push(item);
    }
  }

  return results.slice(0, 500);
}

function parseFlipkartText(text: string): ExtractedOrderItem[] {
  const results: ExtractedOrderItem[] = [];
  const seen = new Set<string>();

  const blocks = text.split(/\n---+\n|(?=\bOD\d{12,22}\b)/).filter((b) => b.trim().length > 10);
  const chunks = blocks.length > 0 ? blocks : [text];

  const noiseRe =
    /^(Delivered|Cancelled|Returned|Refund|Order\s+ID|OD\d+|Color:|Size:|Seller:|Rate\s*&\s*Review|Need\s+help|Download\s+Invoice|My\s+Orders|Filters|Order\s+Status|Order\s+Time|Search\s+your\s+orders|₹|Rs\.?)/i;

  for (const chunk of chunks) {
    const lines = chunk
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const orderIdMatch = chunk.match(/\b(OD\d{12,22})\b/);
    const orderId = orderIdMatch?.[1];

    const dateMatch = chunk.match(
      /(?:Delivered\s+on\s+|on\s+)?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4}-\d{2}-\d{2})/i
    );
    const date = normalizeDateString(dateMatch?.[1]);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (noiseRe.test(line)) continue;
      if (line.length < 6 || line.length > 180) continue;
      if (/^[\d,.\s₹RsINR]+$/i.test(line)) continue;

      const windowText = lines.slice(i, Math.min(i + 5, lines.length)).join(" ");
      const priceMatch = windowText.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
      const price = priceMatch ? Math.round(parseFloat(priceMatch[1].replace(/,/g, ""))) : 0;

      if (price <= 0) continue;

      const dedupe = `${orderId || date}::${line.toLowerCase()}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const item = normalizeItem(
        {
          item: line,
          price,
          date,
          orderId,
        },
        "flipkart"
      );
      if (item) results.push(item);
    }
  }

  return results.slice(0, 500);
}

function parseGenericOrderText(text: string, platform: OrderPlatform): ExtractedOrderItem[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ExtractedOrderItem[] = [];
  const orderIdMatch = text.match(/(?:Order\s*(?:ID|#|No\.?)[:\s#]*)([A-Z0-9-]{6,})/i);
  const dateMatch = text.match(
    /(\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4}|\d{1,2}\/\d{1,2}\/\d{2,4})/i
  );
  const globalOrderId = orderIdMatch?.[1];
  const globalDate = normalizeDateString(dateMatch?.[1]);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      /^(subtotal|total|delivery|gst|tax|discount|savings|order|date|invoice|qty|price|mrp|item|status|actions|completed|processing|cancelled|pending|on hold|refunded|failed|view|order again|pay|shipping|payment method|billing|for \d+ items?|track order|product details?|price information|download invoices?|products?)/i.test(
        line
      ) ||
      /^#\d+\b/.test(line)
    ) {
      continue;
    }

    const sameLinePrice = line.match(/(.+?)\s+(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)(?:\s+(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?))?/i);
    if (sameLinePrice) {
      const name = sameLinePrice[1].replace(/[-–|:]+$/, "").trim();
      const p1 = Math.round(parseFloat(sameLinePrice[2].replace(/,/g, "")));
      const p2 = sameLinePrice[3] ? Math.round(parseFloat(sameLinePrice[3].replace(/,/g, ""))) : 0;
      const item = normalizeItem(
        {
          item: name,
          price: p1,
          mrp: p2 > p1 ? p2 : undefined,
          date: globalDate,
          orderId: globalOrderId,
        },
        platform
      );
      if (item) results.push(item);
      continue;
    }

    if (
      /[a-zA-Z]{3,}/.test(line) &&
      !/^(?:₹|Rs\.?)/i.test(line)
    ) {
      const lookahead = lines.slice(i + 1, Math.min(i + 4, lines.length)).join(" ");
      const nextPrice = lookahead.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (nextPrice) {
        const price = Math.round(parseFloat(nextPrice[1].replace(/,/g, "")));
        const item = normalizeItem(
          {
            item: line,
            price,
            date: globalDate,
            orderId: globalOrderId,
          },
          platform
        );
        if (item) results.push(item);
      }
    }
  }

  return results;
}

async function extractTextWithGemini(
  text: string,
  platform: OrderPlatform
): Promise<ExtractedOrderItem[]> {
  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

  const prompt = `Extract all purchased products from this ${PLATFORM_DISPLAY[platform]} order history text.
Return ONLY a valid JSON array of objects, each with:
{
  "item": "exact product name with pack size/variant if present",
  "specification": "pack size, color, or variant",
  "price": number (paid price in INR as integer),
  "mrp": number (MRP if shown, else 0),
  "date": "YYYY-MM-DD",
  "orderId": "order id if present or empty string",
  "quantity": number
}
Ignore delivery charges, totals, navigation links, and buttons.

TEXT:
${text.slice(0, 18000)}`;

  const result = await model.generateContent(prompt);
  const raw = result.response.text().trim();
  const jsonMatch = raw.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return [];
  const parsed = JSON.parse(jsonMatch[0]);
  return parseOrderJson(parsed, platform);
}

async function extractFromImage(
  base64Data: string,
  mimeType: string,
  platform: OrderPlatform
): Promise<ExtractedOrderItem[]> {
  if (!GEMINI_API_KEY || GEMINI_API_KEY === "your_gemini_api_key_here") {
    return [];
  }

  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const cleanBase64 = base64Data.includes(",") ? base64Data.split(",")[1] : base64Data;

  const prompt = `Read this ${PLATFORM_DISPLAY[platform]} order screenshot or invoice and extract every purchased item.
Return ONLY a valid JSON array of objects with:
{
  "item": "product name + pack size",
  "specification": "weight/variant",
  "price": number (paid price in INR),
  "mrp": number (MRP if visible, else 0),
  "date": "YYYY-MM-DD",
  "orderId": "order id if visible or empty string",
  "quantity": number
}`;

  const result = await model.generateContent([
    prompt,
    { inlineData: { data: cleanBase64, mimeType } },
  ]);

  const raw = result.response.text().trim();
  const jsonMatch = raw.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return [];
  const parsed = JSON.parse(jsonMatch[0]);
  return parseOrderJson(parsed, platform);
}
