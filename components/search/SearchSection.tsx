"use client";

import React, { useState, useRef, useMemo } from "react";
import { detectLanguage, getLanguageLabel, correctProductTypos } from "@/lib/language-detector";
import { APP_VERSION } from "@/lib/version";
import { SearchResult } from "@/lib/search-engine";
import { PurchaseRecord, RecommendedOrderItem } from "@/lib/history-tracker";
import type { OrderPlatform } from "@/app/api/platform-orders/route";
import { VisualSearchModal } from "./VisualSearchModal";
import { WhatsAppImporterModal } from "./WhatsAppImporterModal";
import { VoiceListModal } from "./VoiceListModal";

export interface ShoppingItem {
  id: string;
  raw: string;
  normalized: string;
  language: "en" | "hi" | "mr" | "mixed";
  category: string;
  status: "idle" | "clarifying" | "searching" | "done" | "error";
  results?: SearchResult[];
  prevPurchase?: PurchaseRecord | null;
  watching?: boolean;
}

interface SearchSectionProps {
  items: ShoppingItem[];
  onAddItem: (text: string) => void;
  onAddMultipleItems: (texts: string[]) => void;
  onAddAndSearch?: (texts: string[]) => void;
  onRemoveItem: (id: string) => void;
  onClearItems: () => void;
  onSearchAll: () => void;
  onInstantSearch: (text: string) => void;
  isSearchingAll: boolean;
  onSelectActiveItem: (id: string) => void;
  showToast: (msg: string) => void;
  recommendedOrders?: RecommendedOrderItem[];
  onOpenOrderSync?: (platform?: OrderPlatform) => void;
}

const POPULAR_CATEGORIES = [
  { label: "Groceries", icon: "🛒", query: "Aashirvaad Atta 5kg" },
  { label: "Pharmacy", icon: "💊", query: "Dolo 650 strip" },
  { label: "Daily Dairy", icon: "🥛", query: "Amul Butter 500g" },
  { label: "Personal Care", icon: "🧴", query: "Colgate Toothpaste 200g" },
  { label: "Household", icon: "🧼", query: "Surf Excel Detergent 1kg" },
];

const QUICK_CHIPS = [
  "Dolo 650 strip",
  "Tata Salt 1kg",
  "Fortune Oil 1L",
  "Amul Butter 500g",
  "Volini Gel 50g",
  "Surf Excel 1kg",
];

const AUTOCOMPLETE_CATALOG: Array<{ name: string; icon: string }> = [
  { name: "Dolo 650mg Tablet 15s", icon: "💊" },
  { name: "Dr Ortho Pain Relief Oil 100ml", icon: "💊" },
  { name: "Volini Pain Relief Gel 75g", icon: "💊" },
  { name: "Moov Strong Pain Relief Cream 50g", icon: "💊" },
  { name: "Syndopa Plus Tablet 10s", icon: "💊" },
  { name: "Syndopa CR 10 Tablets", icon: "💊" },
  { name: "Becosules Capsules 20s", icon: "💊" },
  { name: "Zincovit Tablet 15s", icon: "💊" },
  { name: "Shelcal 500mg Tablet 15s", icon: "💊" },
  { name: "Crocin Advance 500mg 15s", icon: "💊" },
  { name: "Eno Fruit Salt Lemon 100g", icon: "💊" },
  { name: "Oral-B Toothbrush", icon: "🪥" },
  { name: "Colgate Strong Teeth Toothpaste 200g", icon: "🪥" },
  { name: "Sensodyne Sensitive Toothpaste 150g", icon: "🪥" },
  { name: "Scotch Brite Bathroom Floor Wiper", icon: "🧹" },
  { name: "Scotch Brite Scrub Pad 3 Pack", icon: "🧽" },
  { name: "Surf Excel Easy Wash Detergent 1kg", icon: "🧼" },
  { name: "Ariel Matic Liquid Detergent 2L", icon: "🧼" },
  { name: "Harpic Power Plus Toilet Cleaner 1L", icon: "🧼" },
  { name: "Lizol Disinfectant Surface Cleaner 2L", icon: "🧼" },
  { name: "Vim Dishwash Gel 750ml", icon: "🧼" },
  { name: "Aashirvaad Shudh Chakki Atta 5kg", icon: "🌾" },
  { name: "Tata Salt 1kg", icon: "🧂" },
  { name: "Tata Sampann Toor Dal 1kg", icon: "🫘" },
  { name: "Fortune Sunlite Sunflower Oil 1L", icon: "🌻" },
  { name: "Amul Pasteurised Butter 500g", icon: "🧈" },
  { name: "Amul Pure Ghee 1L", icon: "🧈" },
  { name: "Daawat Rozana Basmati Rice 5kg", icon: "🍚" },
  { name: "Maggi 2-Minute Noodles 12 Pack", icon: "🍜" },
  { name: "Nescafe Classic Instant Coffee 200g", icon: "☕" },
  { name: "Tata Tea Gold 500g", icon: "🍵" },
  { name: "Dettol Antiseptic Liquid 550ml", icon: "🩹" },
  { name: "Dove Cream Beauty Bathing Bar 4 Pack", icon: "🧴" },
  { name: "Head & Shoulders Anti-Dandruff Shampoo 650ml", icon: "🧴" },
  { name: "Parachute 100% Pure Coconut Oil 600ml", icon: "🥥" },
];

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return dp[m];
}

function fuzzyMatchScore(query: string, candidate: string): number {
  const q = correctProductTypos(query).toLowerCase().trim();
  const c = candidate.toLowerCase();
  if (!q) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 90;
  if (c.includes(q)) return 80;

  const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (qTokens.length === 0) return 0;

  const cWords = c.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  let tokenHits = 0;

  for (const tok of qTokens) {
    if (c.includes(tok)) {
      tokenHits += 1;
    } else {
      const maxDist = tok.length <= 4 ? 1 : tok.length <= 7 ? 2 : 3;
      const hasCloseWord = cWords.some((w) => {
        if (w.startsWith(tok.slice(0, 3)) && tok.length >= 4 && Math.abs(w.length - tok.length) <= 3) {
          return editDistance(tok, w.slice(0, Math.max(tok.length, w.length))) <= maxDist + 1;
        }
        return Math.abs(w.length - tok.length) <= maxDist && editDistance(tok, w) <= maxDist;
      });
      if (hasCloseWord) tokenHits += 0.8;
    }
  }

  const ratio = tokenHits / qTokens.length;
  return ratio >= 0.5 ? Math.round(ratio * 70) : 0;
}

export const SearchSection: React.FC<SearchSectionProps> = ({
  items,
  onAddItem,
  onAddMultipleItems,
  onAddAndSearch,
  onRemoveItem,
  onClearItems,
  onSearchAll,
  onInstantSearch,
  isSearchingAll,
  onSelectActiveItem,
  showToast,
  recommendedOrders = [],
  onOpenOrderSync,
}) => {
  const [inputText, setInputText] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [detectedLang, setDetectedLang] = useState<"en" | "hi" | "mr" | "mixed">("en");
  const [showVisualModal, setShowVisualModal] = useState(false);
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const autocompleteMatches = useMemo(() => {
    const q = inputText.trim();
    if (!q) return [];
    const seen = new Set<string>();
    const candidates: Array<{ name: string; icon: string; badge?: string; price?: number; score: number }> = [];

    for (const { record, orderCount } of recommendedOrders) {
      const score = fuzzyMatchScore(q, record.item);
      if (score > 0 && !seen.has(record.item.toLowerCase())) {
        seen.add(record.item.toLowerCase());
        candidates.push({
          name: record.item,
          icon: "🕒",
          badge: `${record.platform}${orderCount > 1 ? ` • ${orderCount}×` : ""}`,
          price: Math.round(record.total || record.price),
          score: score + 25,
        });
      }
    }

    for (const item of AUTOCOMPLETE_CATALOG) {
      const score = fuzzyMatchScore(q, item.name);
      if (score > 0 && !seen.has(item.name.toLowerCase())) {
        seen.add(item.name.toLowerCase());
        candidates.push({ name: item.name, icon: item.icon, score });
      }
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, 8);
  }, [inputText, recommendedOrders]);

  const handleInputChange = (val: string) => {
    setInputText(val);
    setHighlightedIdx(-1);
    setDetectedLang(detectLanguage(val));
  };

  const handleTriggerSearch = (val?: string) => {
    const textToSearch = (val !== undefined ? val : inputText).trim();
    if (!textToSearch) {
      if (items.length > 0) onSearchAll();
      return;
    }
    onInstantSearch(textToSearch);
    setInputText("");
    setIsSearchOpen(false);
  };

  const handleAddCurrentOnly = () => {
    if (!inputText.trim()) return;
    onAddItem(inputText.trim());
    setInputText("");
    setIsSearchOpen(false);
  };

  return (
    <>
      <section className="search-section">
        {/* Category Pills Strip */}
        <div className="platform-strip" style={{ marginTop: 24, marginBottom: 24, gap: 10 }}>
          <div className="platform-pill" style={{ background: "rgba(59, 130, 246, 0.1)", color: "#60a5fa", borderColor: "rgba(59, 130, 246, 0.3)" }}>
            💊 Pharmacy & Medicines
          </div>
          <div className="platform-pill" style={{ background: "rgba(249, 115, 22, 0.1)", color: "#fb923c", borderColor: "rgba(249, 115, 22, 0.3)" }}>
            🛒 Grocery & 10-Min Essentials
          </div>
          <div className="platform-pill" style={{ background: "rgba(168, 85, 247, 0.1)", color: "#c084fc", borderColor: "rgba(168, 85, 247, 0.3)" }}>
            💄 Personal Care & Wellness
          </div>
          <div className="platform-pill" style={{ background: "rgba(34, 197, 94, 0.1)", color: "#4ade80", borderColor: "rgba(34, 197, 94, 0.3)" }}>
            🛍️ E-Commerce & Retail
          </div>
        </div>

        {/* Search Card */}
        <div className="search-card">
          <div className="search-header">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="search-label">🔍 Add items to compare prices across stores</span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  background: "rgba(34,197,94,0.15)",
                  color: "#22c55e",
                  border: "1px solid rgba(34,197,94,0.3)",
                  borderRadius: 10,
                  padding: "1px 6px",
                }}
              >
                {APP_VERSION}
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className={`lang-badge lang-${detectedLang}`}>
                {getLanguageLabel(detectedLang)}
              </span>
              {onOpenOrderSync && (
                <button
                  className="btn-secondary"
                  style={{ padding: "4px 10px", fontSize: 12, borderRadius: 16, borderColor: "rgba(34,197,94,0.4)", color: "#22c55e" }}
                  onClick={() => onOpenOrderSync("amazon")}
                  title="Connect & sync orders from Amazon, Flipkart, DMart, MedPlus, or DavaIndia"
                >
                  🔗 Sync Orders
                </button>
              )}
              <button
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12, borderRadius: 16 }}
                onClick={() => setShowVoiceModal(true)}
                title="Talk or speak to build your shopping list"
              >
                🎤 Speak List
              </button>
              <button
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12, borderRadius: 16 }}
                onClick={() => setShowVisualModal(true)}
                title="Upload or paste (Ctrl+V) a snapshot of your reorder list"
              >
                📸 Snap List
              </button>
              <button
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12, borderRadius: 16 }}
                onClick={() => setShowWhatsAppModal(true)}
                title="Paste a list from WhatsApp or notes"
              >
                📋 Paste List
              </button>
            </div>
          </div>

          <div className="search-container-relative" style={{ display: "flex", alignItems: "center" }}>
            <span className="search-icon-left">🔍</span>
            <input
              ref={searchInputRef}
              type="text"
              className="jiomart-search-input"
              style={{ paddingRight: inputText ? 140 : 120 }}
              value={inputText}
              onChange={(e) => handleInputChange(e.target.value)}
              onFocus={() => setIsSearchOpen(true)}
              onBlur={() => setTimeout(() => setIsSearchOpen(false), 250)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && autocompleteMatches.length > 0) {
                  e.preventDefault();
                  setIsSearchOpen(true);
                  setHighlightedIdx((prev) => (prev + 1) % autocompleteMatches.length);
                } else if (e.key === "ArrowUp" && autocompleteMatches.length > 0) {
                  e.preventDefault();
                  setHighlightedIdx((prev) => (prev <= 0 ? autocompleteMatches.length - 1 : prev - 1));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (highlightedIdx >= 0 && autocompleteMatches[highlightedIdx]) {
                    handleTriggerSearch(autocompleteMatches[highlightedIdx].name);
                  } else {
                    handleTriggerSearch();
                  }
                }
              }}
              placeholder="Search in English, हिंदी, मराठी (e.g. Dolo 650, आटा 5kg, तेल, Paracetamol)..."
            />

            {/* Visual Search Camera Button */}
            {!inputText && (
              <button
                className="visual-search-btn"
                style={{ right: 88 }}
                title="Scan Prescription or Product Photo"
                onClick={() => setShowVisualModal(true)}
              >
                📷
              </button>
            )}

            {inputText && (
              <button
                className="search-clear-btn"
                style={{ right: 90 }}
                onClick={() => {
                  setInputText("");
                  searchInputRef.current?.focus();
                }}
              >
                ✕
              </button>
            )}

            {/* Instant Search Button */}
            <button
              className="btn-primary"
              style={{
                position: "absolute",
                right: 6,
                top: "50%",
                transform: "translateY(-50%)",
                padding: "8px 16px",
                fontSize: 13,
                fontWeight: 600,
                borderRadius: 24,
                background: "linear-gradient(135deg, #22c55e, #16a34a)",
                boxShadow: "0 2px 8px rgba(34,197,94,0.35)",
                display: "flex",
                alignItems: "center",
                gap: 4,
                zIndex: 2,
              }}
              onClick={() => handleTriggerSearch()}
              title="Compare prices across all stores"
            >
              Search
            </button>

            {/* Dropdown Suggestions */}
            {isSearchOpen && (
              <div className="search-dropdown-overlay">
                {!inputText.trim() ? (
                  <>
                    {recommendedOrders.length > 0 && (
                      <>
                        <div className="dropdown-section-title">🕒 From Your Order History</div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                          {recommendedOrders.slice(0, 8).map(({ record }) => (
                            <span
                              key={record.id}
                              className="quick-chip"
                              style={{ borderColor: "rgba(59,130,246,0.35)" }}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleTriggerSearch(record.item);
                              }}
                            >
                              🕒 {record.item}
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                    <div className="dropdown-section-title">Popular Categories</div>
                    <div className="popular-categories">
                      {POPULAR_CATEGORIES.map((cat) => (
                        <div
                          key={cat.label}
                          className="cat-bubble-wrap"
                          onClick={() => handleTriggerSearch(cat.query)}
                        >
                          <div className="cat-bubble">{cat.icon}</div>
                          <span className="cat-bubble-label">{cat.label}</span>
                        </div>
                      ))}
                    </div>

                    <div className="dropdown-section-title">Trending Searches in India</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {QUICK_CHIPS.map((chip) => (
                        <span
                          key={chip}
                          className="quick-chip"
                          onClick={() => handleTriggerSearch(chip)}
                        >
                          + {chip}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    {autocompleteMatches.length > 0 && (
                      <>
                        <div className="dropdown-section-title">Smart Suggestions (Click to Compare or + Add to List)</div>
                        {autocompleteMatches.map((match, idx) => (
                          <div
                            key={match.name}
                            className="autocomplete-row"
                            style={{
                              background: idx === highlightedIdx ? "rgba(34, 197, 94, 0.12)" : undefined,
                              justifyContent: "space-between",
                            }}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleTriggerSearch(match.name);
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
                              <div className="autocomplete-img" style={{ display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>
                                {match.icon}
                              </div>
                              <span className="autocomplete-text" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {match.name}
                              </span>
                              {match.badge && (
                                <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 8, background: "rgba(59,130,246,0.15)", color: "#60a5fa", fontWeight: 600, flexShrink: 0 }}>
                                  {match.badge}{match.price && match.price > 0 ? ` • ₹${match.price}` : ""}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: "3px 8px", fontSize: 11, flexShrink: 0 }}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onAddItem(match.name);
                                setInputText("");
                                setHighlightedIdx(-1);
                              }}
                            >
                              + List
                            </button>
                          </div>
                        ))}
                      </>
                    )}
                    <div className="dropdown-section-title">Direct Comparison</div>
                    <div
                      className="autocomplete-row"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleTriggerSearch(inputText);
                      }}
                    >
                      <div className="autocomplete-img" style={{ display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>
                        🔍
                      </div>
                      <span className="autocomplete-text">Compare <strong>&ldquo;{inputText}&rdquo;</strong> across stores</span>
                    </div>
                    <div
                      className="autocomplete-row"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onAddItem(inputText.trim());
                        setInputText("");
                      }}
                    >
                      <div className="autocomplete-img" style={{ display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>
                        ➕
                      </div>
                      <span className="autocomplete-text">Add <strong>&ldquo;{inputText}&rdquo;</strong> to shopping list</span>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Search Actions */}
          <div className="search-actions">
            <button
              className="btn-primary"
              style={{
                background: "linear-gradient(135deg, #22c55e, #16a34a)",
                boxShadow: "0 4px 15px rgba(34,197,94,0.35)",
              }}
              onClick={() => {
                if (inputText.trim()) {
                  handleTriggerSearch();
                } else {
                  onSearchAll();
                }
              }}
              disabled={(items.length === 0 && !inputText.trim()) || isSearchingAll}
            >
              {isSearchingAll ? (
                <>
                  <span className="spinner" /> Searching Across 18+ Stores…
                </>
              ) : inputText.trim() ? (
                `🔍 Compare Prices for "${inputText.trim()}"`
              ) : (
                `🔍 Compare Prices for ${items.length} Item${items.length === 1 ? "" : "s"}`
              )}
            </button>

            {items.length > 0 && (
              <button className="btn-secondary" onClick={onClearItems}>
                🗑️ Clear List
              </button>
            )}
          </div>
        </div>

        {/* Item List Tags */}
        {items.length > 0 && (
          <div className="item-list">
            {items.map((item) => (
              <div
                key={item.id}
                className={`item-tag ${item.prevPurchase ? "purchased" : ""} ${
                  item.status === "searching" ? "searching" : ""
                }`}
                onClick={() => {
                  if (item.status === "done") {
                    onSelectActiveItem(item.id);
                  }
                }}
                style={{ cursor: item.status === "done" ? "pointer" : "default" }}
              >
                <span style={{ fontSize: 20 }}>
                  {item.status === "searching"
                    ? "⏳"
                    : item.status === "done"
                    ? "✅"
                    : item.status === "error"
                    ? "❌"
                    : "📦"}
                </span>
                <div style={{ flex: 1 }}>
                  <div className="item-tag-name">{item.raw}</div>
                  {item.normalized !== item.raw && (
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      → {item.normalized}
                    </div>
                  )}
                </div>
                {item.prevPurchase && (
                  <span className="item-badge badge-purchased">⭐ Prev. Purchased</span>
                )}
                {item.category !== "all" && (
                  <span className="item-badge badge-cat">{item.category}</span>
                )}
                {item.status === "done" && (
                  <span className="item-badge badge-done">
                    {item.results?.length} stores
                  </span>
                )}
                <button
                  className="item-remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveItem(item.id);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        {/* Historical Order Recommendations (Amazon, Flipkart, DMart) */}
        {recommendedOrders.length > 0 && (
          <div
            style={{
              marginTop: 22,
              padding: "16px 18px",
              borderRadius: 16,
              background: "var(--bg-card)",
              border: "1px solid var(--border-color)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>
                  🔄 Recommended from Your Past Orders
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  Click any item you bought before on Amazon, Flipkart, DMart, MedPlus, or DavaIndia to check today&apos;s best price
                </div>
              </div>
              {onOpenOrderSync && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: "4px 10px" }}
                    onClick={() => onOpenOrderSync("amazon")}
                  >
                    + Amazon
                  </button>
                  <button
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: "4px 10px" }}
                    onClick={() => onOpenOrderSync("flipkart")}
                  >
                    + Flipkart
                  </button>
                  <button
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: "4px 10px" }}
                    onClick={() => onOpenOrderSync("medplus")}
                  >
                    + MedPlus
                  </button>
                  <button
                    className="btn-secondary"
                    style={{ fontSize: 11, padding: "4px 10px" }}
                    onClick={() => onOpenOrderSync("davaindia")}
                  >
                    + DavaIndia
                  </button>
                </div>
              )}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                gap: 10,
              }}
            >
              {recommendedOrders.slice(0, 8).map(({ record, orderCount }) => (
                <div
                  key={record.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 12,
                    border: "1px solid var(--border-color)",
                    background: "var(--bg-secondary)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        lineHeight: 1.35,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {record.item}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                      {record.platform} • Paid ₹{Math.round(record.total || record.price)}
                      {orderCount > 1 ? ` • Bought ${orderCount}×` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn-primary"
                      style={{ flex: 1, padding: "5px 8px", fontSize: 11 }}
                      onClick={() => handleTriggerSearch(record.item)}
                    >
                      🔍 Check Price
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ padding: "5px 8px", fontSize: 11 }}
                      onClick={() => {
                        onAddItem(record.item);
                        showToast(`➕ Added "${record.item}" to your list`);
                      }}
                      title="Add to multi-item list"
                    >
                      + List
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Visual Search / Snapshot Reorder Modal */}
      <VisualSearchModal
        isOpen={showVisualModal}
        onClose={() => setShowVisualModal(false)}
        onAddItems={onAddMultipleItems}
        onAddAndSearch={onAddAndSearch}
        showToast={showToast}
      />

      {/* Voice List Modal */}
      <VoiceListModal
        isOpen={showVoiceModal}
        onClose={() => setShowVoiceModal(false)}
        onAddItems={onAddMultipleItems}
        onAddAndSearch={onAddAndSearch}
        showToast={showToast}
      />

      {/* WhatsApp Importer Modal */}
      <WhatsAppImporterModal
        isOpen={showWhatsAppModal}
        onClose={() => setShowWhatsAppModal(false)}
        onAddItems={onAddMultipleItems}
        showToast={showToast}
      />
    </>
  );
};
