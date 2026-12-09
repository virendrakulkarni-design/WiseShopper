// lib/history-tracker.ts
// Local CSV purchase history management using papaparse

import Papa from "papaparse";
import { format } from "date-fns";
import { getSeedDMartRecords } from "@/data/dmart-seed";

export interface PurchaseRecord {
  id: string;
  date: string;
  item: string;
  specification: string;
  platform: string;
  price: number;
  delivery: number;
  total: number;
  mrp: number;
  savings: number;
  rating: number;
  link: string;
  category: string;
  points_earned: number;
  pincode: string;
  payment_method: string;
  orderId?: string;
  source?: "dmart_sync" | "manual";
}

const STORAGE_KEY = "wiseshopper_history";
const SEED_FLAG_KEY = "wiseshopper_dmart_seed_v1";

function parseStoredHistory(): PurchaseRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = Papa.parse<PurchaseRecord>(raw, {
      header: true,
      dynamicTyping: true,
      skipEmptyLines: true,
    });
    return (parsed.data || []).map((r) => ({
      ...r,
      orderId: r.orderId ? String(r.orderId) : undefined,
      pincode: r.pincode ? String(r.pincode) : "",
    }));
  } catch {
    return [];
  }
}

export function loadHistory(): PurchaseRecord[] {
  if (typeof window === "undefined") return [];
  let records = parseStoredHistory();
  try {
    if (!localStorage.getItem(SEED_FLAG_KEY)) {
      const seed = getSeedDMartRecords();
      const seen = new Set(
        records.map((r) => buildDedupeKey(r.platform, r.item, r.date, r.total, r.orderId))
      );
      const toAdd = seed.filter(
        (s) => !seen.has(buildDedupeKey(s.platform, s.item, s.date, s.total, s.orderId))
      );
      records = [...records, ...toAdd];
      saveHistory(records);
      localStorage.setItem(SEED_FLAG_KEY, "1");
    }
  } catch {
    // ignore storage quota errors
  }
  return records;
}

export function restoreDMartSeed(): PurchaseRecord[] {
  if (typeof window === "undefined") return [];
  localStorage.removeItem(SEED_FLAG_KEY);
  return loadHistory();
}

export function saveHistory(records: PurchaseRecord[]): void {
  if (typeof window === "undefined") return;
  const csv = Papa.unparse(records, { header: true });
  localStorage.setItem(STORAGE_KEY, csv);
}

export function addPurchase(record: Omit<PurchaseRecord, "id" | "date">): PurchaseRecord {
  const history = loadHistory();
  const newRecord: PurchaseRecord = {
    ...record,
    id: Date.now().toString(),
    date: format(new Date(), "yyyy-MM-dd HH:mm"),
  };
  history.unshift(newRecord);
  saveHistory(history);
  return newRecord;
}

export function importPurchases(
  records: Array<Omit<PurchaseRecord, "id"> & { id?: string }>
): { added: number; skipped: number; total: number; records: PurchaseRecord[] } {
  const existing = loadHistory();
  const seenKeys = new Set(
    existing.map((r) => buildDedupeKey(r.platform, r.item, r.date, r.total, r.orderId))
  );

  let added = 0;
  let skipped = 0;
  const toInsert: PurchaseRecord[] = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const key = buildDedupeKey(rec.platform, rec.item, rec.date, rec.total, rec.orderId);
    if (seenKeys.has(key)) {
      skipped++;
      continue;
    }
    seenKeys.add(key);
    toInsert.push({
      ...rec,
      id: rec.id || `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      date: rec.date || format(new Date(), "yyyy-MM-dd HH:mm"),
    });
    added++;
  }

  const merged = [...toInsert, ...existing];
  saveHistory(merged);
  return { added, skipped, total: merged.length, records: merged };
}

function buildDedupeKey(
  platform: string,
  item: string,
  date: string,
  total: number,
  orderId?: string
): string {
  const normItem = (item || "").toLowerCase().replace(/\s+/g, " ").trim();
  const normPlatform = (platform || "").toLowerCase().trim();
  if (orderId) {
    return `${normPlatform}::${String(orderId).toLowerCase().trim()}::${normItem}`;
  }
  const day = (date || "").slice(0, 10);
  return `${normPlatform}::${day}::${normItem}::${Math.round(total || 0)}`;
}

export function deletePurchase(id: string): PurchaseRecord[] {
  const updated = loadHistory().filter((r) => r.id !== id);
  saveHistory(updated);
  return updated;
}

export function clearHistory(): void {
  saveHistory([]);
}

export function getSavedDMartItems(limit = 16): PurchaseRecord[] {
  const history = loadHistory();
  const dmartRecords = history.filter((r) =>
    (r.platform || "").toLowerCase().includes("dmart")
  );
  const source = dmartRecords.length > 0 ? dmartRecords : history;

  // Count frequency and keep most recent record per item
  const statsMap = new Map<string, { rec: PurchaseRecord; count: number }>();
  for (const rec of source) {
    const key = rec.item.toLowerCase().trim();
    const existing = statsMap.get(key);
    if (!existing) {
      statsMap.set(key, { rec, count: 1 });
    } else {
      existing.count += 1;
      if (rec.date > existing.rec.date) {
        existing.rec = rec;
      }
    }
  }

  return Array.from(statsMap.values())
    .sort((a, b) => b.count - a.count || b.rec.date.localeCompare(a.rec.date))
    .slice(0, limit)
    .map((entry) => entry.rec);
}

const VARIANT_MODIFIERS = [
  "unsalted", "salted", "sugar free", "diet", "zero", "decaf",
  "brown", "chocolate", "vanilla", "green", "black", "red", "yellow", "white",
  "chilti", "unpolished", "active", "gold", "lite", "cr", "plus", "forte", "sr",
  "lemon", "jasmine", "aqua", "orange", "mango", "masala", "peppy", "veggie", "classic"
];

function hasVariantConflict(queryLower: string, recordLower: string): boolean {
  for (const mod of VARIANT_MODIFIERS) {
    const re = new RegExp("\\b" + mod + "\\b", "i");
    const inQuery = re.test(queryLower);
    const inRecord = re.test(recordLower);
    if (inQuery !== inRecord) {
      // Allow "classic" or "regular" if query didn't specify any modifier,
      // but strict conflict for dietary/form modifiers like unsalted, sugar free, chocolate, vanilla, cr, plus, etc.
      if (["unsalted", "salted", "sugar free", "diet", "zero", "decaf", "chocolate", "vanilla", "cr", "plus", "forte", "sr", "green", "brown", "active", "gold", "lite"].includes(mod)) {
        return true;
      }
    }
  }
  return false;
}

export function wasItemPurchasedBefore(itemName: string): PurchaseRecord | null {
  const history = loadHistory();
  const lq = itemName.toLowerCase().trim();
  if (!lq) return null;

  // 1. Direct substring match (prefer most recent, respecting variant modifiers)
  const directMatches = history.filter((r) => {
    const ri = (r.item || "").toLowerCase().trim();
    if (hasVariantConflict(lq, ri)) return false;
    return ri.includes(lq) || lq.includes(ri);
  });
  if (directMatches.length > 0) {
    return directMatches.sort((a, b) => b.date.localeCompare(a.date))[0];
  }

  // 2. Token overlap match (e.g. "Tata Salt" matches "Tata Salt 1 Kg", but "Amul Butter 500gm" won't match "Amul Unsalted Butter 500Gm")
  const normTokens = (str: string) =>
    str
      .replace(/(\d+)(gm|g|kg|ml|l|ltr)\b/gi, "$1 $2")
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1 && !["pack", "box", "pcs", "bottle", "pouch", "gm", "kg", "ml"].includes(t));

  const queryTokens = normTokens(lq);
  if (queryTokens.length === 0) return null;

  let bestMatch: PurchaseRecord | null = null;
  let bestScore = 0;

  for (const r of history) {
    const ri = (r.item || "").toLowerCase();
    if (hasVariantConflict(lq, ri)) continue;
    const matched = queryTokens.filter((t) => new RegExp("\\b" + t + "\\b", "i").test(ri)).length;
    const ratio = matched / queryTokens.length;
    if (matched >= 2 && ratio >= 0.65 && (ratio > bestScore || (ratio === bestScore && bestMatch && r.date > bestMatch.date))) {
      bestScore = ratio;
      bestMatch = r;
    }
  }

  return bestMatch;
}

export function getTotalSavings(): {
  totalSavings: number;
  totalOrders: number;
  topPlatform: string;
  totalPoints: number;
} {
  const history = loadHistory();
  const totalSavings = history.reduce((sum, r) => sum + (r.savings || 0), 0);
  const totalPoints = history.reduce((sum, r) => sum + (r.points_earned || 0), 0);

  const platformCounts: Record<string, number> = {};
  history.forEach((r) => {
    platformCounts[r.platform] = (platformCounts[r.platform] || 0) + 1;
  });
  const topPlatform =
    Object.entries(platformCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || "—";

  return {
    totalSavings,
    totalOrders: history.length,
    topPlatform,
    totalPoints,
  };
}

export function exportHistoryCSV(): string {
  const history = loadHistory();
  return Papa.unparse(history, { header: true });
}

export function downloadHistoryCSV(): void {
  const csv = exportHistoryCSV();
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `wiseshopper_history_${format(new Date(), "yyyyMMdd")}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function getPointsByPlatform(): Record<string, number> {
  const history = loadHistory();
  const points: Record<string, number> = {};
  history.forEach((r) => {
    points[r.platform] = (points[r.platform] || 0) + (r.points_earned || 0);
  });
  return points;
}
