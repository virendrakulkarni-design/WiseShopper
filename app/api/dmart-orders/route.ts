// app/api/dmart-orders/route.ts
// Parses DMart Ready order history from browser-extracted JSON, pasted order/invoice text, or receipt screenshots

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

export interface ExtractedDMartItem {
  item: string;
  specification: string;
  price: number;
  mrp: number;
  savings: number;
  date: string;
  orderId?: string;
  category: string;
  quantity?: number;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { mode = "text", content = "", mimeType = "image/jpeg" } = body;

    if (!content || (typeof content === "string" && !content.trim())) {
      return NextResponse.json({ error: "No order data provided" }, { status: 400 });
    }

    if (mode === "json") {
      const items = parseDMartJson(content);
      return NextResponse.json({ items, source: "json", count: items.length });
    }

    if (mode === "image") {
      const items = await extractFromImage(content, mimeType);
      return NextResponse.json({ items, source: "vision", count: items.length });
    }

    // Text mode: try deterministic parser first; if Gemini is available and text looks unstructured, use Gemini
    const trimmed = String(content).trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const items = parseDMartJson(trimmed);
        if (items.length > 0) {
          return NextResponse.json({ items, source: "json", count: items.length });
        }
      } catch {
        // Fall through to text parsing
      }
    }

    if (GEMINI_API_KEY && GEMINI_API_KEY !== "your_gemini_api_key_here") {
      try {
        const aiItems = await extractTextWithGemini(trimmed);
        if (aiItems.length > 0) {
          return NextResponse.json({ items: aiItems, source: "gemini", count: aiItems.length });
        }
      } catch (err) {
        console.warn("[api/dmart-orders] Gemini text parse failed, using deterministic fallback:", err);
      }
    }

    const fallbackItems = parseDMartTextDeterministic(trimmed);
    return NextResponse.json({
      items: fallbackItems,
      source: "parser",
      count: fallbackItems.length,
    });
  } catch (error) {
    console.error("[api/dmart-orders] error:", error);
    return NextResponse.json(
      { error: "Failed to parse DMart orders", items: [] },
      { status: 500 }
    );
  }
}

function guessCategory(name: string): string {
  const lq = name.toLowerCase();
  if (/(tablet|capsule|syrup|dolo|paracetamol|medicine|bandage|ointment|gel)/.test(lq)) {
    return "medicines";
  }
  if (/(surf|detergent|vim|harpic|lizol|cleaner|mop|scrub|tissue|napkin)/.test(lq)) {
    return "household";
  }
  if (/(shampoo|soap|toothpaste|colgate|cream|lotion|face wash|deodorant|hair oil)/.test(lq)) {
    return "personal_care";
  }
  return "grocery";
}

function normalizeItem(raw: Partial<ExtractedDMartItem>): ExtractedDMartItem | null {
  const name = (raw.item || "").toString().replace(/\s+/g, " ").trim();
  if (!name || name.length < 2) return null;

  const price = Math.max(0, Math.round(Number(raw.price) || 0));
  const mrpRaw = Math.round(Number(raw.mrp) || 0);
  const mrp = mrpRaw >= price && mrpRaw > 0 ? mrpRaw : Math.round(price * 1.12);
  const savings = Math.max(0, mrp - price);

  return {
    item: name,
    specification: (raw.specification || "").toString().trim() || "DMart Ready Order",
    price,
    mrp,
    savings,
    date: (raw.date || new Date().toISOString().slice(0, 10)).toString().trim(),
    orderId: raw.orderId ? String(raw.orderId).trim() : undefined,
    category: raw.category || guessCategory(name),
    quantity: Number(raw.quantity) || 1,
  };
}

function parseDMartJson(input: unknown): ExtractedDMartItem[] {
  const parsed = typeof input === "string" ? JSON.parse(input) : input;
  const results: ExtractedDMartItem[] = [];

  const pushEntry = (entry: Record<string, unknown>, fallbackDate?: string, fallbackOrderId?: string) => {
    const itemName =
      (entry.item as string) ||
      (entry.name as string) ||
      (entry.productName as string) ||
      (entry.title as string) ||
      (entry.description as string) ||
      "";
    const price =
      Number(entry.price ?? entry.dmartPrice ?? entry.sellingPrice ?? entry.salePrice ?? entry.total ?? 0);
    const mrp = Number(entry.mrp ?? entry.listPrice ?? entry.actualPrice ?? 0);
    const date = String(entry.date ?? entry.orderDate ?? entry.createdAt ?? fallbackDate ?? new Date().toISOString().slice(0, 10)).slice(0, 16);
    const orderId = String(entry.orderId ?? entry.orderNumber ?? fallbackOrderId ?? "");

    const normalized = normalizeItem({
      item: itemName,
      specification: String(entry.specification ?? entry.variant ?? entry.packSize ?? entry.uom ?? ""),
      price,
      mrp,
      date,
      orderId: orderId || undefined,
      quantity: Number(entry.quantity ?? entry.qty ?? 1),
      category: entry.category as string | undefined,
    });
    if (normalized) results.push(normalized);
  };

  if (Array.isArray(parsed)) {
    for (const el of parsed) {
      if (el && typeof el === "object") {
        const obj = el as Record<string, unknown>;
        if (Array.isArray(obj.items)) {
          const orderDate = String(obj.date ?? obj.orderDate ?? "");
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
    const list = (obj.orders || obj.items || obj.data || []) as unknown[];
    if (Array.isArray(list)) {
      return parseDMartJson(list);
    }
  }

  return results;
}

function parseDMartTextDeterministic(text: string): ExtractedDMartItem[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2);

  const items: ExtractedDMartItem[] = [];
  let currentDate = new Date().toISOString().slice(0, 10);
  let currentOrderId: string | undefined;

  const ignorePattern = /^(my orders|order summary|subtotal|delivery|total|savings|payment|status|delivered|cancelled|reorder|view details|dmart ready|track order|address|invoice)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Detect Order ID
    const orderMatch = line.match(/order\s*(?:id|no|#)?\s*[:\-]?\s*([A-Z0-9\-]{5,})/i);
    if (orderMatch) {
      currentOrderId = orderMatch[1];
    }

    // Detect Date (e.g., 12 Oct 2026, 2026-10-12, 12/10/2026)
    const isoDate = line.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const dmyDate = line.match(/\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b/i);
    const slashDate = line.match(/\b(\d{1,2}[\/\-]\d{1,2}[\/\-]20\d{2})\b/);
    if (isoDate) currentDate = isoDate[1];
    else if (dmyDate) {
      const parsed = new Date(dmyDate[1]);
      if (!isNaN(parsed.getTime())) currentDate = parsed.toISOString().slice(0, 10);
    } else if (slashDate) {
      currentDate = slashDate[1];
    }

    if (ignorePattern.test(line)) continue;

    // Extract prices on the same line: e.g. "Aashirvaad Atta 5kg  ₹245  MRP ₹290" or "Tata Salt 1kg - Rs 25"
    const priceMatches = [...line.matchAll(/(?:₹|Rs\.?|INR)\s*(\d+(?:\.\d{1,2})?)/gi)].map((m) =>
      parseFloat(m[1])
    );

    if (priceMatches.length > 0) {
      const cleanedName = line
        .replace(/(?:MRP|DMart|Price|Save|You Save)?\s*(?:₹|Rs\.?|INR)\s*\d+(?:\.\d{1,2})?/gi, "")
        .replace(/[\|\t]+/g, " ")
        .replace(/^\d+[\.\)]\s*/, "")
        .replace(/\s{2,}/g, " ")
        .trim();

      if (cleanedName.length >= 3 && !ignorePattern.test(cleanedName)) {
        const sortedPrices = [...priceMatches].sort((a, b) => a - b);
        const price = sortedPrices[0];
        const mrp = sortedPrices.length > 1 ? sortedPrices[sortedPrices.length - 1] : Math.round(price * 1.1);
        const norm = normalizeItem({
          item: cleanedName,
          price,
          mrp,
          date: currentDate,
          orderId: currentOrderId,
        });
        if (norm) items.push(norm);
        continue;
      }
    }

    // Check if next line has price for this item name
    if (i + 1 < lines.length && !/^(?:₹|Rs\.?)/i.test(line) && /[a-zA-Z]{3,}/.test(line)) {
      const nextLine = lines[i + 1];
      const nextPrices = [...nextLine.matchAll(/(?:₹|Rs\.?|INR)\s*(\d+(?:\.\d{1,2})?)/gi)].map((m) =>
        parseFloat(m[1])
      );
      if (nextPrices.length > 0 && nextLine.replace(/(?:MRP|₹|Rs\.?|INR|\d|\.|Qty|x|\s)/gi, "").length < 10) {
        const sortedPrices = [...nextPrices].sort((a, b) => a - b);
        const price = sortedPrices[0];
        const mrp = sortedPrices.length > 1 ? sortedPrices[sortedPrices.length - 1] : Math.round(price * 1.1);
        const norm = normalizeItem({
          item: line.replace(/^\d+[\.\)]\s*/, ""),
          price,
          mrp,
          date: currentDate,
          orderId: currentOrderId,
        });
        if (norm) {
          items.push(norm);
          i++; // skip consumed price line
        }
      }
    }
  }

  return items;
}

async function extractTextWithGemini(rawText: string): Promise<ExtractedDMartItem[]> {
  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

  const prompt = `You are a parser for Indian DMart Ready order history / invoices.
Extract every purchased product item from the text below.
Return ONLY a valid JSON array of objects with these exact fields:
[
  {
    "item": "Full product name with pack size/weight (e.g. Aashirvaad Shudh Chakki Atta 5kg)",
    "specification": "Pack size or variant (e.g. 5 kg)",
    "price": 245,
    "mrp": 290,
    "date": "YYYY-MM-DD",
    "orderId": "Order ID if visible or null",
    "quantity": 1,
    "category": "grocery" | "household" | "personal_care" | "medicines"
  }
]
Ignore totals, delivery fees, tax lines, and navigation menus. If MRP is missing, estimate MRP ~10% above price.

Text to parse:
${rawText.slice(0, 12000)}`;

  const res = await model.generateContent(prompt);
  const text = res.response.text();
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const jsonStr = jsonMatch ? jsonMatch[1] : text.trim();
  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((p) => normalizeItem(p)).filter((x): x is ExtractedDMartItem => x !== null);
}

async function extractFromImage(imageBase64: string, mimeType: string): Promise<ExtractedDMartItem[]> {
  if (!GEMINI_API_KEY || GEMINI_API_KEY === "your_gemini_api_key_here") {
    return [];
  }
  const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

  const prompt = `Analyze this screenshot of a DMart Ready order history page or DMart paper/PDF bill.
Extract every purchased product item with its price, MRP, and order date.
Return ONLY a valid JSON array:
[
  {
    "item": "Product name with weight/size",
    "specification": "Pack size",
    "price": 120,
    "mrp": 145,
    "date": "YYYY-MM-DD",
    "orderId": "Order ID if visible or null",
    "quantity": 1,
    "category": "grocery" | "household" | "personal_care" | "medicines"
  }
]`;

  const result = await model.generateContent([
    prompt,
    { inlineData: { data: base64Data, mimeType } },
  ]);
  const text = result.response.text();
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const jsonStr = jsonMatch ? jsonMatch[1] : text.trim();
  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((p) => normalizeItem(p)).filter((x): x is ExtractedDMartItem => x !== null);
}
