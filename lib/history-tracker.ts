// lib/history-tracker.ts
// Local CSV purchase history management using papaparse

import Papa from "papaparse";
import { format } from "date-fns";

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

export function loadHistory(): PurchaseRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = Papa.parse<PurchaseRecord>(raw, {
      header: true,
      dynamicTyping: true,
      skipEmptyLines: true,
    });
    return parsed.data || [];
  } catch {
    return [];
  }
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
    return `${normPlatform}::${orderId.toLowerCase().trim()}::${normItem}`;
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

export function getSavedDMartItems(limit = 12): PurchaseRecord[] {
  const history = loadHistory();
  const dmartRecords = history.filter((r) =>
    (r.platform || "").toLowerCase().includes("dmart")
  );
  const source = dmartRecords.length > 0 ? dmartRecords : history;

  const uniqueMap = new Map<string, PurchaseRecord>();
  for (const rec of source) {
    const key = rec.item.toLowerCase().trim();
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, rec);
    }
  }
  return Array.from(uniqueMap.values()).slice(0, limit);
}

export function wasItemPurchasedBefore(itemName: string): PurchaseRecord | null {
  const history = loadHistory();
  const lq = itemName.toLowerCase().trim();
  if (!lq) return null;

  // 1. Direct substring match
  const direct = history.find((r) => {
    const ri = (r.item || "").toLowerCase().trim();
    return ri.includes(lq) || lq.includes(ri);
  });
  if (direct) return direct;

  // 2. Token overlap match (e.g. "Aashirvaad Atta" matches "Aashirvaad Shudh Chakki Atta 5kg")
  const queryTokens = lq
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !["pack", "box", "pcs", "bottle", "pouch"].includes(t));

  if (queryTokens.length === 0) return null;

  let bestMatch: PurchaseRecord | null = null;
  let bestScore = 0;

  for (const r of history) {
    const ri = (r.item || "").toLowerCase();
    const matched = queryTokens.filter((t) => ri.includes(t)).length;
    const ratio = matched / queryTokens.length;
    if (matched >= 2 && ratio >= 0.6 && ratio > bestScore) {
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
