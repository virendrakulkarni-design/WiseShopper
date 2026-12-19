"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { detectLanguage, normalizeToEnglish } from "@/lib/language-detector";
import { rankResults, SearchResult } from "@/lib/search-engine";
import { optimizeCart, BundlePlan } from "@/lib/price-optimizer";
import {
  loadHistory,
  wasItemPurchasedBefore,
  getTotalSavings,
  addPurchase,
  deletePurchase,
  getRecommendedReorderItems,
  RecommendedOrderItem,
  PurchaseRecord,
} from "@/lib/history-tracker";
import { getSavedLocation, saveSelectedLocation, LocationInfo } from "@/lib/locations";
import { APP_VERSION } from "@/lib/version";

// Modular Components
import { Navbar } from "@/components/navbar/Navbar";
import { SearchSection, ShoppingItem } from "@/components/search/SearchSection";
import { ResultsTable } from "@/components/results/ResultsTable";
import { CartOptimizer } from "@/components/optimizer/CartOptimizer";
import { HistoryView } from "@/components/history/HistoryView";
import { OrderSyncModal } from "@/components/history/OrderSyncModal";
import type { OrderPlatform } from "@/app/api/platform-orders/route";
import { SavingsDashboard } from "@/components/savings/SavingsDashboard";
import { ClarificationModal, ClarificationData } from "@/components/ui/ClarificationModal";

const PINNED_PRICES_KEY = "wiseshopper_pinned_prices_v1";

function loadPinnedPrices(): Record<string, { price: number; mrp?: number }> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(PINNED_PRICES_KEY) || "{}");
  } catch {
    return {};
  }
}

function applyPinnedPrices(query: string, results: SearchResult[]): SearchResult[] {
  const pinned = loadPinnedPrices();
  const lq = query.toLowerCase().trim();
  const updated = results.map((r) => {
    const entry = pinned[`${lq}::${r.platform.id}`];
    if (!entry || entry.price <= 0) return r;
    const price = entry.price;
    const mrp = entry.mrp && entry.mrp > price ? entry.mrp : price;
    const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0;
    const deliveryCharge =
      (r.platform.deliveryThreshold > 0 && price >= r.platform.deliveryThreshold) ||
      r.platform.deliveryThreshold === 0
        ? 0
        : r.platform.avgDelivery;
    return {
      ...r,
      estimatedPrice: price,
      estimatedMrp: mrp,
      discount,
      deliveryCharge,
      totalCost: price + deliveryCharge,
      priceVerified: true,
      priceSource: "user_pinned" as const,
      badge: "📌 Live Price Pinned",
    };
  });
  return rankResults(updated);
}

function genId() {
  return Math.random().toString(36).slice(2, 10);
}

export default function WiseShopper() {
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [clarification, setClarification] = useState<ClarificationData | null>(null);
  const [isSearchingAll, setIsSearchingAll] = useState(false);
  const [isLiveScraping, setIsLiveScraping] = useState(false);
  const [liveScrapeProgress, setLiveScrapeProgress] = useState<string>("");
  const [liveScrapeFound, setLiveScrapeFound] = useState<number>(0);
  const [storeFetchGrid, setStoreFetchGrid] = useState<
    Array<{ id: string; name: string; status: "pending" | "ok" | "not_found" | "blocked" | "error"; price?: number }>
  >([]);
  const [showFetchGridHover, setShowFetchGridHover] = useState(false);
  const [cartPlans, setCartPlans] = useState<BundlePlan[]>([]);
  const [splitPlan, setSplitPlan] = useState<BundlePlan[]>([]);
  const [splitSavings, setSplitSavings] = useState(0);
  const [history, setHistory] = useState<PurchaseRecord[]>([]);
  const [stats, setStats] = useState({ totalSavings: 0, totalOrders: 0, topPlatform: "—", totalPoints: 0 });
  const [view, setView] = useState<"home" | "results" | "history" | "savings">("home");
  const [location, setLocationState] = useState<LocationInfo>(getSavedLocation());
  const [theme, setTheme] = useState<string>("dark");
  const [cartSelections, setCartSelections] = useState<Record<string, boolean>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showOrderSync, setShowOrderSync] = useState(false);
  const [syncInitialPlatform, setSyncInitialPlatform] = useState<OrderPlatform>("amazon");
  const [recommendedOrders, setRecommendedOrders] = useState<RecommendedOrderItem[]>([]);
  const autoScrapedIdsRef = useRef<Set<string>>(new Set());

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const setLocation = (loc: LocationInfo) => {
    setLocationState(loc);
    saveSelectedLocation(loc);
    showToast(`📍 Location updated to ${loc.area}, ${loc.city} (${loc.pincode})`);
  };

  useEffect(() => {
    setHistory(loadHistory());
    setRecommendedOrders(getRecommendedReorderItems(1000));
    setStats(getTotalSavings());
    setLocationState(getSavedLocation());

    // Restore saved theme or default to dark
    try {
      const savedTheme = localStorage.getItem("wiseshopper_theme");
      if (savedTheme) {
        setTheme(savedTheme);
      } else {
        setTheme("dark");
      }
    } catch {}
  }, []);

  const handleSetTheme = (newTheme: string) => {
    setTheme(newTheme);
    try {
      localStorage.setItem("wiseshopper_theme", newTheme);
    } catch {}
  };

  useEffect(() => {
    document.body.classList.remove("theme-light", "theme-dark", "theme-professional");
    document.body.classList.add(`theme-${theme}`);
    try {
      localStorage.setItem("wiseshopper_theme", theme);
    } catch {}
  }, [theme]);

  // ── Add single item ──
  const addItem = (itemText: string) => {
    const lang = detectLanguage(itemText);
    const normalized = lang !== "en" ? normalizeToEnglish(itemText) : itemText;
    const prev = wasItemPurchasedBefore(normalized);
    const newItem: ShoppingItem = {
      id: genId(),
      raw: itemText,
      normalized,
      language: lang,
      category: "all",
      status: "idle",
      results: undefined,
      prevPurchase: prev,
    };
    setItems((prevItems) => [...prevItems, newItem]);
    showToast(`🛒 Added "${itemText}"`);
  };

  // ── Add multiple items ──
  const buildShoppingItems = (itemTexts: string[], status: ShoppingItem["status"]): ShoppingItem[] =>
    itemTexts.map((text) => {
      const lang = detectLanguage(text);
      const normalized = lang !== "en" ? normalizeToEnglish(text) : text;
      return {
        id: genId(),
        raw: text,
        normalized,
        language: lang,
        category: "all",
        status,
        results: undefined,
        prevPurchase: wasItemPurchasedBefore(normalized),
      };
    });

  const addMultipleItems = (itemTexts: string[]) => {
    setItems((prev) => [...prev, ...buildShoppingItems(itemTexts, "idle")]);
  };

  const addMultipleAndSearch = async (itemTexts: string[]) => {
    const newItems = buildShoppingItems(itemTexts, "searching");
    setItems((prev) => [...prev, ...newItems]);
    setIsSearchingAll(true);
    setView("results");
    if (newItems[0]) setActiveItemId(newItems[0].id);

    await Promise.all(
      newItems.map(async (it) => {
        const res = await searchItem(it);
        setItems((prev) =>
          prev.map((p) => (p.id === it.id ? { ...p, status: "done", results: res } : p))
        );
      })
    );
    setIsSearchingAll(false);
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const clearItems = () => {
    setItems([]);
  };

  // ── Clarify item with Gemini ──
  const clarifyItem = useCallback(async (item: ShoppingItem) => {
    try {
      const res = await fetch("/api/clarify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: item.normalized, language: item.language }),
      });
      const data = await res.json();

      if (data.needsClarification && data.suggestions?.length > 0) {
        setClarification({
          itemId: item.id,
          itemRaw: item.raw,
          question: data.clarificationQuestion || "Please clarify specification:",
          suggestions: data.suggestions,
          category: data.category || "all",
        });
        setItems((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, status: "clarifying" } : i))
        );
        return false;
      }

      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? { ...i, category: data.category || "all", normalized: data.normalizedName || i.normalized }
            : i
        )
      );
      return true;
    } catch {
      return true;
    }
  }, []);

  // ── Search single item ──
  const searchItem = useCallback(async (item: ShoppingItem): Promise<SearchResult[]> => {
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "searching" } : i)));

    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: item.normalized, category: item.category }),
      });
      const data = await res.json();
      const rawResults: SearchResult[] = data.results || [];
      const correctedName = data.normalized || item.normalized;
      const results = applyPinnedPrices(correctedName, rawResults);

      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? { ...i, normalized: correctedName, status: "done", category: data.category || i.category, results }
            : i
        )
      );
      return results;
    } catch {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "error" } : i)));
      return [];
    }
  }, []);

  // ── Immediate Single Item Search ──
  const handleInstantSearch = async (text: string) => {
    if (!text || !text.trim()) return;
    const clean = text.trim();
    const lang = detectLanguage(clean);
    const normalized = lang !== "en" ? normalizeToEnglish(clean) : clean;
    const prev = wasItemPurchasedBefore(normalized);
    const newItem: ShoppingItem = {
      id: genId(),
      raw: clean,
      normalized,
      language: lang,
      category: "all",
      status: "searching",
      results: undefined,
      prevPurchase: prev,
    };

    setItems((prevItems) => {
      const existing = prevItems.filter((i) => i.raw.toLowerCase() !== clean.toLowerCase());
      return [...existing, newItem];
    });

    setActiveItemId(newItem.id);
    setView("results");
    setIsSearchingAll(true);

    // Run direct search immediately without blocking
    const results = await searchItem(newItem);
    if (results.length > 0) {
      setActiveItemId(newItem.id);
      const { singlePlatformPlans, bestSplit, savings } = optimizeCart([
        { itemName: newItem.normalized, results },
      ]);
      setCartPlans(singlePlatformPlans);
      setSplitPlan(bestSplit);
      setSplitSavings(savings);
    }
    setIsSearchingAll(false);
  };

  // ── Search ALL items & run cart optimizer ──
  const searchAll = async () => {
    if (items.length === 0) return;
    setIsSearchingAll(true);
    setView("results");

    const completedItems: { itemName: string; results: SearchResult[] }[] = [];
    let firstFoundId: string | null = null;

    for (const item of items) {
      if (item.status === "done" && item.results && item.results.length > 0) {
        completedItems.push({ itemName: item.normalized, results: item.results });
        if (!firstFoundId) firstFoundId = item.id;
        continue;
      }
      const results = await searchItem(item);
      if (results.length > 0) {
        completedItems.push({ itemName: item.normalized, results });
        if (!firstFoundId) firstFoundId = item.id;
      }
    }

    if (firstFoundId) {
      setActiveItemId(firstFoundId);
    } else if (items[0]) {
      setActiveItemId(items[0].id);
    }

    if (completedItems.length > 0) {
      const { singlePlatformPlans, bestSplit, savings } = optimizeCart(completedItems);
      setCartPlans(singlePlatformPlans);
      setSplitPlan(bestSplit);
      setSplitSavings(savings);
    }
    setIsSearchingAll(false);
  };

  // ── Clarification resolution ──
  const resolveClarification = async (selectedText: string) => {
    if (!clarification) return;
    const { itemId, category } = clarification;
    const updatedItem = items.find((i) => i.id === itemId);
    if (!updatedItem) return;

    const newItem: ShoppingItem = {
      ...updatedItem,
      normalized: selectedText,
      category,
      status: "searching",
    };

    setItems((prev) => prev.map((i) => (i.id === itemId ? newItem : i)));
    setClarification(null);
    setIsSearchingAll(true);

    const results = await searchItem(newItem);
    if (results.length > 0) {
      setActiveItemId(newItem.id);
      const { singlePlatformPlans, bestSplit, savings } = optimizeCart([
        { itemName: newItem.normalized, results },
      ]);
      setCartPlans(singlePlatformPlans);
      setSplitPlan(bestSplit);
      setSplitSavings(savings);
    }
    setIsSearchingAll(false);
  };

  // ── Search generic alternative ──
  const searchGenericAlternative = (genericName: string) => {
    addItem(genericName);
    showToast(`🌿 Added generic "${genericName}" to comparison list!`);
  };

  // ── Toggle cart selection ──
  const toggleCartSelection = (key: string, result: SearchResult, item: ShoppingItem) => {
    setCartSelections((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = true;
      }
      return next;
    });
  };

  // ── Fetch live prices & offers via local Chrome/Edge tabs (when running on PC) ──
  const handleFetchLiveLocal = useCallback(async (explicitTarget?: ShoppingItem) => {
    const targetItem =
      explicitTarget ||
      items.find((i) => i.id === activeItemId) ||
      items.find((i) => i.status === "done");
    if (!targetItem || !targetItem.results || targetItem.results.length === 0) return;

    const MEDICINE_PORTAL_ORDER = [
      "1mg",
      "apollo",
      "netmeds",
      "medplus",
      "pharmeasy",
      "davaindia",
      "wellnessforever",
      "jan_aushadhi",
    ];
    const isMedicineItem =
      targetItem.category === "medicines" ||
      targetItem.category === "healthcare" ||
      targetItem.category === "vitamins";

    const orderedPlatforms = [...targetItem.results]
      .sort((a, b) => {
        if (Boolean(a.platform.isOwnerPortal) !== Boolean(b.platform.isOwnerPortal)) {
          return a.platform.isOwnerPortal ? -1 : 1;
        }
        if (!isMedicineItem) return 0;
        const ia = MEDICINE_PORTAL_ORDER.indexOf(a.platform.id);
        const ib = MEDICINE_PORTAL_ORDER.indexOf(b.platform.id);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      })
      .map((r) => ({
        id: r.platform.id,
        name: r.platform.name,
        searchUrl: r.searchUrl,
        isOwnerPortal: r.platform.isOwnerPortal,
        ownerBrand: r.platform.ownerBrand,
        ownerSearchQuery: r.platform.ownerSearchQuery,
      }));

    autoScrapedIdsRef.current.add(targetItem.id);
    setIsLiveScraping(true);
    setLiveScrapeProgress(`0/${orderedPlatforms.length}`);
    setLiveScrapeFound(0);
    setStoreFetchGrid(
      orderedPlatforms.map((p) => ({ id: p.id, name: p.name, status: "pending" }))
    );

    const applyScrapedResult = (s: {
      platformId: string;
      status: string;
      price?: number;
      mrp?: number;
      deliveryFee?: number;
      title?: string;
      imageUrl?: string;
      offerText?: string;
      inStock?: boolean;
      specMismatch?: boolean;
      specNote?: string;
    }) => {
      if (!s || s.status !== "ok" || !s.price || s.price <= 0) return false;
      setItems((prev) => {
        const updatedItems = prev.map((it) => {
          if (it.id !== targetItem.id || !it.results) return it;
          const updatedResults = rankResults(
            it.results.map((r) => {
              if (r.platform.id !== s.platformId) return r;
              const price = s.price!;
              const mrp = s.mrp && s.mrp > price ? s.mrp : price;
              const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0;
              const deliveryCharge =
                typeof s.deliveryFee === "number"
                  ? s.deliveryFee
                  : (r.platform.deliveryThreshold > 0 && price >= r.platform.deliveryThreshold) ||
                    r.platform.deliveryThreshold === 0
                  ? 0
                  : r.platform.avgDelivery;
              return {
                ...r,
                estimatedPrice: price,
                estimatedMrp: mrp,
                discount,
                deliveryCharge,
                totalCost: price + deliveryCharge,
                inStock: s.inStock ?? true,
                priceVerified: true,
                priceSource: "live_scraped" as const,
                imageUrl: s.imageUrl || r.imageUrl,
                liveOffer: s.offerText,
                liveTitle: s.title,
                specMismatch: s.specMismatch,
                specNote: s.specNote,
                badge: s.specMismatch
                  ? `⚠️ Pack/Spec Differs`
                  : s.offerText
                  ? `⚡ ${s.offerText.slice(0, 26)}`
                  : "⚡ Live Verified",
              };
            })
          );
          return { ...it, results: updatedResults };
        });

        const completed = updatedItems
          .filter((i) => i.status === "done" && i.results && i.results.length > 0)
          .map((i) => ({ itemName: i.normalized, results: i.results! }));
        if (completed.length > 0) {
          const { singlePlatformPlans, bestSplit, savings } = optimizeCart(completed);
          setCartPlans(singlePlatformPlans);
          setSplitPlan(bestSplit);
          setSplitSavings(savings);
        }
        return updatedItems;
      });
      return true;
    };

    try {
      const res = await fetch("/api/local-scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: targetItem.normalized,
          pincode: location.pincode,
          stream: true,
          platforms: orderedPlatforms,
        }),
      });

      const contentType = res.headers.get("content-type") || "";
      let checkedCount = 0;
      let successCount = 0;

      if (contentType.includes("ndjson") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const s = JSON.parse(line);
              checkedCount++;
              const matchedOk = applyScrapedResult(s);
              if (matchedOk) {
                successCount++;
                setLiveScrapeFound(successCount);
              }
              setStoreFetchGrid((prev) =>
                prev.map((row) =>
                  row.id === s.platformId
                    ? {
                        ...row,
                        status: (s.status as "ok" | "not_found" | "blocked" | "error") || "error",
                        price: matchedOk ? s.price : undefined,
                      }
                    : row
                )
              );
              setLiveScrapeProgress(`${checkedCount}/${orderedPlatforms.length}`);
            } catch {
              // ignore malformed stream line
            }
          }
        }
        if (buffer.trim()) {
          try {
            const s = JSON.parse(buffer.trim());
            checkedCount++;
            if (applyScrapedResult(s)) successCount++;
          } catch {}
        }
      } else {
        const data = await res.json();
        if (!data.supported) {
          showToast(`ℹ️ ${data.reason || "Local browser scraping requires running on your PC (npm run dev)."}`);
          return;
        }
        for (const s of data.results || []) {
          if (applyScrapedResult(s)) successCount++;
        }
      }

      if (successCount > 0) {
        showToast(`⚡ Scraped live prices from ${successCount}/${targetItem.results.length} stores`);
      } else {
        showToast("⚠️ Stores blocked headless fetch or showed no matching card — try Check Live Price ↗");
      }
    } catch {
      showToast("❌ Local live scrape failed — check console or pin price manually.");
    } finally {
      setIsLiveScraping(false);
      setLiveScrapeProgress("");
    }
  }, [items, activeItemId, location.pincode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isLocal =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (!isLocal || view !== "results" || isLiveScraping || isSearchingAll) return;

    const active =
      items.find((i) => i.id === activeItemId) || items.find((i) => i.status === "done");
    if (
      active &&
      active.status === "done" &&
      active.results &&
      active.results.length > 0 &&
      !autoScrapedIdsRef.current.has(active.id) &&
      !active.results.some((r) => r.priceSource === "live_scraped")
    ) {
      handleFetchLiveLocal(active);
    }
  }, [view, activeItemId, items, isLiveScraping, isSearchingAll, handleFetchLiveLocal]);

  // ── Pin live price seen on a portal ──
  const handlePinPrice = (itemId: string, platformId: string, price: number, mrp?: number) => {
    const targetItem = items.find((i) => i.id === itemId);
    if (!targetItem || !targetItem.results) return;

    const pinned = loadPinnedPrices();
    pinned[`${targetItem.normalized.toLowerCase().trim()}::${platformId}`] = { price, mrp };
    try {
      localStorage.setItem(PINNED_PRICES_KEY, JSON.stringify(pinned));
    } catch {}

    const updatedResults = applyPinnedPrices(targetItem.normalized, targetItem.results);
    const updatedItems = items.map((i) =>
      i.id === itemId ? { ...i, results: updatedResults } : i
    );
    setItems(updatedItems);

    const completed = updatedItems
      .filter((i) => i.status === "done" && i.results && i.results.length > 0)
      .map((i) => ({ itemName: i.normalized, results: i.results! }));
    if (completed.length > 0) {
      const { singlePlatformPlans, bestSplit, savings } = optimizeCart(completed);
      setCartPlans(singlePlatformPlans);
      setSplitPlan(bestSplit);
      setSplitSavings(savings);
    }
    showToast(`📌 Pinned live price ₹${price} for ${platformId}`);
  };

  // ── Direct Browser CSV Export (Serverless Safe) ──
  const exportCartCsv = () => {
    const rows: string[] = [];
    rows.push(["Platform", "Item", "Price (INR)", "Delivery (INR)", "Total (INR)", "Link"].join(","));

    for (const key of Object.keys(cartSelections)) {
      if (!cartSelections[key]) continue;
      const [platformId, itemId] = key.split("-");
      const item = items.find((it) => it.id === itemId);
      if (!item || !item.results) continue;
      const result = item.results.find((r) => r.platform.id === platformId);
      if (!result) continue;

      rows.push([
        `"${result.platform.name}"`,
        `"${item.normalized}"`,
        result.estimatedPrice,
        result.deliveryCharge,
        result.totalCost,
        `"${result.searchUrl}"`,
      ].join(","));
    }

    if (rows.length <= 1) {
      showToast("Select at least 1 item using checkboxes to export.");
      return;
    }

    const csvContent = rows.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `wiseshopper_cart_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("📥 Exported selected cart to CSV!");
  };

  // ── Record a purchase ──
  const handleOrdersSynced = (updatedHistory: PurchaseRecord[]) => {
    setHistory(updatedHistory);
    setRecommendedOrders(getRecommendedReorderItems(1000));
    setStats(getTotalSavings());
  };

  const handleDeleteHistoryRecord = (id: string) => {
    const updated = deletePurchase(id);
    setHistory(updated);
    setRecommendedOrders(getRecommendedReorderItems(1000));
    setStats(getTotalSavings());
    showToast("🗑️ Removed record from saved history");
  };

  const handleRecordPurchase = (item: ShoppingItem, result: SearchResult) => {
    addPurchase({
      item: item.normalized,
      specification: item.raw,
      platform: result.platform.name,
      price: result.estimatedPrice,
      delivery: result.deliveryCharge,
      total: result.totalCost,
      mrp: result.estimatedMrp,
      savings: result.estimatedMrp - result.estimatedPrice,
      rating: result.rating,
      link: result.searchUrl,
      category: item.category,
      points_earned: Math.floor(result.estimatedPrice * 0.01),
      pincode: location.pincode,
      payment_method: "UPI",
    });
    setHistory(loadHistory());
    setRecommendedOrders(getRecommendedReorderItems(1000));
    setStats(getTotalSavings());
    showToast(`✅ Purchase recorded! Saved ₹${result.estimatedMrp - result.estimatedPrice} on ${item.normalized}`);
  };

  const hasDoneResults = items.some((i) => i.status === "done" && i.results && i.results.length > 0);

  return (
    <div className="main-content">
      {/* Toast Notification */}
      {toastMsg && <div className="toast-notification">{toastMsg}</div>}

      {/* Navbar */}
      <Navbar
        view={view}
        setView={setView}
        theme={theme}
        setTheme={handleSetTheme}
        location={location}
        setLocation={setLocation}
        hasResults={hasDoneResults}
      />

      {/* Clarification Modal */}
      <ClarificationModal
        clarification={clarification}
        onClose={() => setClarification(null)}
        onResolve={resolveClarification}
      />

      {/* HOME VIEW */}
      {view === "home" && (
        <SearchSection
          items={items}
          onAddItem={addItem}
          onAddMultipleItems={addMultipleItems}
          onAddAndSearch={addMultipleAndSearch}
          onRemoveItem={removeItem}
          onClearItems={clearItems}
          onSearchAll={searchAll}
          onInstantSearch={handleInstantSearch}
          isSearchingAll={isSearchingAll}
          onSelectActiveItem={(id) => {
            setActiveItemId(id);
            setView("results");
          }}
          showToast={showToast}
          recommendedOrders={recommendedOrders}
          onOpenOrderSync={(plat?: OrderPlatform) => {
            setSyncInitialPlatform(plat || "amazon");
            setShowOrderSync(true);
          }}
        />
      )}

      {/* RESULTS VIEW */}
      {view === "results" && (
        <section className="results-section" style={{ maxWidth: "96vw", width: "100%" }}>
          <div className="results-header">
            <div>
              <div className="results-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>📊 Multi-Platform Price Comparison</span>
                <span style={{ fontSize: 12, padding: "2px 8px", background: "rgba(34,197,94,0.15)", color: "#22c55e", border: "1px solid rgba(34,197,94,0.4)", borderRadius: 12, fontWeight: 700 }}>
                  {APP_VERSION}
                </span>
              </div>
              <div className="results-subtitle">
                Delivering to <strong>{location.area}, {location.city} ({location.pincode})</strong> • Real-time offers & live delivery charges
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div
                style={{ position: "relative" }}
                onMouseEnter={() => storeFetchGrid.length > 0 && setShowFetchGridHover(true)}
                onMouseLeave={() => setShowFetchGridHover(false)}
              >
                <button
                  className="btn-primary"
                  onClick={() => handleFetchLiveLocal()}
                  disabled={isLiveScraping || isSearchingAll}
                  title="Hover to view per-store fetch status grid"
                  style={{ padding: "8px 14px", fontSize: 13 }}
                >
                  {isLiveScraping
                    ? `⏳ Checking ${liveScrapeProgress || "…"} (${liveScrapeFound} found)`
                    : storeFetchGrid.length > 0
                    ? `⚡ Live Prices (${storeFetchGrid.filter((s) => s.status === "ok").length}/${storeFetchGrid.length}) ▾`
                    : "⚡ Fetch Live Prices (Local PC)"}
                </button>

                {showFetchGridHover && storeFetchGrid.length > 0 && (
                  <div
                    style={{
                      position: "absolute",
                      top: "calc(100% + 8px)",
                      right: 0,
                      width: 440,
                      maxWidth: "90vw",
                      zIndex: 60,
                      padding: "12px 14px",
                      borderRadius: 12,
                      background: "var(--bg-card)",
                      border: "1px solid var(--border-color)",
                      boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                      {isLiveScraping
                        ? `⏳ Live Store Price Check (${liveScrapeProgress} • ${liveScrapeFound} found)`
                        : `✅ Store Price Check (${storeFetchGrid.filter((s) => s.status === "ok").length}/${storeFetchGrid.length} found)`}
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                        gap: 6,
                      }}
                    >
                      {storeFetchGrid.map((st) => {
                        const isChecked = st.status !== "pending";
                        const isOk = st.status === "ok";
                        return (
                          <div
                            key={st.id}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 6,
                              padding: "5px 8px",
                              borderRadius: 8,
                              fontSize: 11.5,
                              background: isOk
                                ? "rgba(34, 197, 94, 0.1)"
                                : isChecked
                                ? "var(--bg-secondary)"
                                : "rgba(245, 158, 11, 0.06)",
                              border: isOk
                                ? "1px solid rgba(34, 197, 94, 0.35)"
                                : "1px solid var(--border-color)",
                            }}
                          >
                            <label style={{ display: "flex", alignItems: "center", gap: 6, margin: 0, cursor: "default", minWidth: 0 }}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                readOnly
                                style={{ accentColor: isOk ? "#22c55e" : "#64748b" }}
                              />
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: isOk ? 600 : 400 }}>
                                {st.name}
                              </span>
                            </label>
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                color: isOk ? "#22c55e" : isChecked ? "var(--text-muted)" : "#fbbf24",
                                flexShrink: 0,
                              }}
                            >
                              {isOk ? `₹${st.price}` : st.status === "pending" ? "⏳" : st.status === "blocked" ? "Blocked" : "—"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <button className="btn-secondary" onClick={() => setView("home")}>
                ← Back to Search
              </button>
              {isSearchingAll && (
                <span className="btn-secondary">
                  <span className="spinner" /> Searching…
                </span>
              )}
            </div>
          </div>

          <div className="demo-notice">
            ℹ️ <strong>Verified Pricing Policy</strong>: WiseShopper never guesses or invents prices. <strong>✓ Verified Invoice</strong> prices come from your saved DMart bills; other portals show <strong>Check Live Price ↗</strong> (and you can click <strong>📌 Pin Live Price</strong> to save the exact price you see on Blinkit/Zepto/Amazon for comparison).
          </div>

          <ResultsTable
            items={items}
            activeItemId={activeItemId}
            setActiveItemId={setActiveItemId}
            cartSelections={cartSelections}
            onToggleCartSelection={toggleCartSelection}
            onRecordPurchase={handleRecordPurchase}
            onSearchGeneric={searchGenericAlternative}
            onExportCsv={exportCartCsv}
            pincode={location.pincode}
            onPinPrice={handlePinPrice}
            storeStatusMap={Object.fromEntries(storeFetchGrid.map((s) => [s.id, s.status]))}
          />

          {/* Cart Optimizer Section */}
          <CartOptimizer
            plans={cartPlans}
            splitPlan={splitPlan}
            savings={splitSavings}
          />
        </section>
      )}

      {/* HISTORY VIEW */}
      {view === "history" && (
        <HistoryView
          history={history}
          onOpenOrderSync={(plat?: OrderPlatform) => {
            setSyncInitialPlatform(plat || "amazon");
            setShowOrderSync(true);
          }}
          onDeleteRecord={handleDeleteHistoryRecord}
        />
      )}

      {/* SAVINGS VIEW */}
      {view === "savings" && <SavingsDashboard stats={stats} history={history} />}

      {/* Multi-Platform Order Sync Modal (Amazon, Flipkart, DMart, MedPlus, DavaIndia) */}
      <OrderSyncModal
        isOpen={showOrderSync}
        onClose={() => setShowOrderSync(false)}
        pincode={location.pincode}
        onOrdersSynced={handleOrdersSynced}
        showToast={showToast}
        initialPlatform={syncInitialPlatform}
      />

      {/* FOOTER */}
      <footer className="footer">
        <div>🛒 WiseShopper — Smart Price Comparison & Cart Optimizer | Location: {location.city} ({location.pincode})</div>
        <div style={{ marginTop: 6 }}>
          Compare prices across Amazon, Flipkart, Blinkit, Zepto, Swiggy Instamart, 1mg, Apollo, Netmeds, DMart & 10+ Indian stores.
        </div>
      </footer>
    </div>
  );
}
