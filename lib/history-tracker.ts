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
  quantity?: number;
  source?: "dmart_sync" | "amazon_sync" | "flipkart_sync" | "medplus_sync" | "davaindia_sync" | "manual";
}

const STORAGE_KEY = "wiseshopper_history";
const SEED_FLAG_KEY = "wiseshopper_dmart_seed_v3";
const SYNC_CHECKPOINT_KEY = "wiseshopper_sync_checkpoints_v1";

const HISTORY_COLUMNS: Array<keyof PurchaseRecord> = [
  "id",
  "date",
  "item",
  "specification",
  "platform",
  "price",
  "delivery",
  "total",
  "mrp",
  "savings",
  "rating",
  "link",
  "category",
  "points_earned",
  "pincode",
  "payment_method",
  "orderId",
  "quantity",
  "source",
];

export interface SyncCheckpoint {
  lastSyncedAt: string;
  latestOrderDate: string;
  knownOrderIds: string[];
  totalSynced: number;
}

export function getSyncCheckpoint(platform: string): SyncCheckpoint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SYNC_CHECKPOINT_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, SyncCheckpoint>;
    return map[platform.toLowerCase()] || null;
  } catch {
    return null;
  }
}

export function updateSyncCheckpoint(
  platform: string,
  items: Array<{ date?: string; orderId?: string }>
): SyncCheckpoint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SYNC_CHECKPOINT_KEY);
    const map: Record<string, SyncCheckpoint> = raw ? JSON.parse(raw) : {};
    const key = platform.toLowerCase();
    const prev = map[key];

    const dates = items.map((i) => (i.date || "").slice(0, 10)).filter(Boolean).sort();
    const newestDate = dates[dates.length - 1] || prev?.latestOrderDate || "";
    const newOrderIds = items.map((i) => i.orderId).filter((id): id is string => Boolean(id));
    const mergedIds = Array.from(new Set([...(prev?.knownOrderIds || []), ...newOrderIds])).slice(-200);

    const updated: SyncCheckpoint = {
      lastSyncedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
      latestOrderDate:
        prev?.latestOrderDate && prev.latestOrderDate > newestDate ? prev.latestOrderDate : newestDate,
      knownOrderIds: mergedIds,
      totalSynced: (prev?.totalSynced || 0) + items.length,
    };
    map[key] = updated;
    localStorage.setItem(SYNC_CHECKPOINT_KEY, JSON.stringify(map));
    return updated;
  } catch {
    return null;
  }
}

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
    return (parsed.data || [])
      .filter(
        (r) =>
          !/^(track order|product details?|price information|download invoices?|products?)$/i.test(
            (r.item || "").trim()
          )
      )
      .map((r) => ({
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
  const normalized = records.map((r) => ({
    ...r,
    orderId: r.orderId ?? "",
    quantity: r.quantity ?? 1,
    source: r.source ?? "manual",
  }));
  const csv = Papa.unparse(normalized, { header: true, columns: HISTORY_COLUMNS });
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

export interface RecommendedOrderItem {
  record: PurchaseRecord;
  orderCount: number;
}

export function getRecommendedReorderItems(limit = 12): RecommendedOrderItem[] {
  const history = loadHistory();
  const statsMap = new Map<string, { record: PurchaseRecord; orderCount: number }>();

  for (const rec of history) {
    const key = rec.item.toLowerCase().trim();
    if (!key) continue;
    const existing = statsMap.get(key);
    if (!existing) {
      statsMap.set(key, { record: rec, orderCount: 1 });
    } else {
      existing.orderCount += 1;
      if (rec.date > existing.record.date) {
        existing.record = rec;
      }
    }
  }

  return Array.from(statsMap.values())
    .sort((a, b) => b.orderCount - a.orderCount || b.record.date.localeCompare(a.record.date))
    .slice(0, limit);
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
      if (["unsalted", "salted", "sugar free", "diet", "zero", "decaf", "chocolate", "vanilla", "cr", "plus", "forte", "sr", "green", "brown", "active", "gold", "lite"].includes(mod)) {
        return true;
      }
    }
  }
  const specRe = /\b(\d+(?:\.\d+)?)\s*(tablets?|tabs?|capsules?|caps?|strips?|pcs?|gm|g|kg|ml|l|ltr|mg|mcg|s)\b/gi;
  const qSpecs = [...queryLower.matchAll(specRe)].map((m) => `${m[1]}${m[2].replace(/s$/, "").replace(/^gm$/, "g")}`);
  const rSpecs = [...recordLower.matchAll(specRe)].map((m) => `${m[1]}${m[2].replace(/s$/, "").replace(/^gm$/, "g")}`);
  if (qSpecs.length > 0 && rSpecs.length > 0) {
    const hasCommon = qSpecs.some((qs) => rSpecs.includes(qs));
    if (!hasCommon) return true;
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
