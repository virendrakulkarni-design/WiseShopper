"use client";

import React, { useState, useRef } from "react";
import { SearchResult, SortCriteria, SortField, multiSort } from "@/lib/search-engine";
import { ShoppingItem } from "../search/SearchSection";
import { findGenericSubstitute, GenericSubstitute } from "@/lib/medicine-substitutes";
import { GenericSubstituteModal } from "./GenericSubstituteModal";

interface ResultsTableProps {
  items: ShoppingItem[];
  activeItemId: string | null;
  setActiveItemId: (id: string) => void;
  cartSelections: Record<string, boolean>;
  onToggleCartSelection: (key: string, result: SearchResult, item: ShoppingItem) => void;
  onRecordPurchase: (item: ShoppingItem, result: SearchResult) => void;
  onSearchGeneric: (genericName: string) => void;
  onExportCsv: () => void;
  pincode: string;
  onPinPrice?: (itemId: string, platformId: string, price: number, mrp?: number) => void;
  storeStatusMap?: Record<string, "pending" | "ok" | "not_found" | "blocked" | "error">;
}

const SORT_FIELDS: { field: SortField; label: string; icon: string; defaultDir: "asc" | "desc" }[] = [
  { field: "total", label: "Total Cost", icon: "₹", defaultDir: "asc" },
  { field: "price", label: "Item Price", icon: "🏷️", defaultDir: "asc" },
  { field: "delivery", label: "Delivery Fee", icon: "🚚", defaultDir: "asc" },
  { field: "rating", label: "Rating", icon: "⭐", defaultDir: "desc" },
  { field: "positiveReviews", label: "Positive %", icon: "👍", defaultDir: "desc" },
  { field: "discount", label: "Discount %", icon: "🎯", defaultDir: "desc" },
];

function formatINR(n: number) {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

function renderStars(rating: number) {
  const full = Math.floor(rating);
  const half = rating - full >= 0.5;
  let s = "★".repeat(full);
  if (half) s += "½";
  return s;
}

export const ResultsTable: React.FC<ResultsTableProps> = ({
  items,
  activeItemId,
  setActiveItemId,
  cartSelections,
  onToggleCartSelection,
  onRecordPurchase,
  onSearchGeneric,
  onExportCsv,
  pincode,
  onPinPrice,
  storeStatusMap = {},
}) => {
  const [sortCriteria, setSortCriteria] = useState<SortCriteria[]>([]);
  const [filterFreeOnly, setFilterFreeOnly] = useState(false);
  const [filterInStockOnly, setFilterInStockOnly] = useState(false);
  const [filterPriceMin, setFilterPriceMin] = useState<string>("");
  const [filterPriceMax, setFilterPriceMax] = useState<string>("");
  const [filterRatingMin, setFilterRatingMin] = useState<string>("");
  const [showFiltersPane, setShowFiltersPane] = useState<boolean>(false);
  const [filterDiscountMin, setFilterDiscountMin] = useState<string>("");
  const [selectedSubstitute, setSelectedSubstitute] = useState<GenericSubstitute | null>(null);
  const [hoveredCard, setHoveredCard] = useState<{ result: SearchResult; x: number; y: number } | null>(null);
  const [quickDetailResult, setQuickDetailResult] = useState<SearchResult | null>(null);
  const [pinningKey, setPinningKey] = useState<string | null>(null);
  const [pinPriceInput, setPinPriceInput] = useState<string>("");

  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
  };

  const handleMouseEnter = (e: React.MouseEvent, r: SearchResult) => {
    clearHoverTimer();
    const rect = e.currentTarget.getBoundingClientRect();
    const winW = typeof window !== "undefined" ? window.innerWidth : 1200;
    const winH = typeof window !== "undefined" ? window.innerHeight : 800;
    const isRightNearEdge = rect.right + 380 > winW;
    const xPos = isRightNearEdge ? Math.max(16, rect.left - 372) : rect.right + 12;
    const yPos = Math.max(16, Math.min(rect.top - 16, winH - 420));

    setHoveredCard({ result: r, x: xPos, y: yPos });
  };

  const handleMouseLeave = () => {
    clearHoverTimer();
    hoverTimeoutRef.current = setTimeout(() => {
      setHoveredCard(null);
    }, 150);
  };

  const doneItems = items.filter((i) => i.results && i.results.length > 0);
  const isSearching = items.some((i) => i.status === "searching");
  const currentItem = doneItems.find((i) => i.id === activeItemId) || doneItems[0];

  if (!currentItem || !currentItem.results || currentItem.results.length === 0) {
    if (isSearching) {
      return (
        <div style={{ textAlign: "center", padding: "60px 20px" }}>
          <div className="spinner" style={{ width: 44, height: 44, margin: "0 auto 16px" }} />
          <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)" }}>
            Searching across 18+ Indian stores…
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 6 }}>
            Comparing live prices on 1mg, Apollo, PharmEasy, Blinkit, Amazon, Netmeds, MedPlus…
          </div>
        </div>
      );
    }
    return (
      <div style={{ textAlign: "center", padding: "60px 20px", color: "var(--text-muted)" }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
        <div>No search results yet. Type an item above and click &ldquo;Search&rdquo;.</div>
      </div>
    );
  }

  // Check if generic medicine substitute is available
  const genericSub = findGenericSubstitute(currentItem.normalized || currentItem.raw);

  // Apply sorting
  const sorted = sortCriteria.length > 0
    ? multiSort(currentItem.results, sortCriteria)
    : currentItem.results;

  // Apply intelligent filters
  const filtered = sorted.filter((r) => {
    if (filterFreeOnly && r.deliveryCharge !== 0) return false;
    if (filterInStockOnly && !r.inStock) return false;
    if (filterPriceMin && r.estimatedPrice < Number(filterPriceMin)) return false;
    if (filterPriceMax && r.estimatedPrice > Number(filterPriceMax)) return false;
    if (filterRatingMin && r.rating < Number(filterRatingMin)) return false;
    if (filterDiscountMin && r.discount < Number(filterDiscountMin)) return false;
    return true;
  });

  const selectedCount = Object.values(cartSelections).filter(Boolean).length;

  return (
    <div className="results-table-wrap">
      {/* Item Switcher Tabs */}
      <div className="item-tabs">
        {doneItems.map((item) => (
          <button
            key={item.id}
            className={`item-tab ${currentItem.id === item.id ? "active" : ""}`}
            onClick={() => setActiveItemId(item.id)}
          >
            {item.prevPurchase && "⭐ "}{item.normalized}
          </button>
        ))}
      </div>

      {/* Main Item Summary Card */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: 16,
          background: "var(--bg-primary)",
          borderRadius: 12,
          border: "1px solid var(--border)",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          {(() => {
            const isCleanProductImg = (url?: string) =>
              Boolean(
                url &&
                  /^https?:\/\//i.test(url) &&
                  !/picsum\.photos|logo|icon|favicon|sprite|badge|avatar|banner|placeholder/i.test(url)
              );
            const realImageUrl =
              sorted.find((r) => r.priceVerified && !r.specMismatch && isCleanProductImg(r.imageUrl))?.imageUrl ||
              sorted.find((r) => r.priceVerified && isCleanProductImg(r.imageUrl))?.imageUrl;
            if (realImageUrl) {
              return (
                <img
                  src={realImageUrl}
                  alt={currentItem.normalized}
                  style={{ width: 64, height: 64, objectFit: "contain", borderRadius: 8, background: "white", padding: 4 }}
                />
              );
            }
            return (
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 10,
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border-color)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 28,
                }}
              >
                {currentItem.category === "medicines" ? "💊" : currentItem.category === "grocery" ? "🛒" : "📦"}
              </div>
            );
          })()}
          <div>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "1.15rem", fontWeight: 700, color: "var(--text-primary)" }}>
              {currentItem.normalized}
            </h3>
            <div style={{ fontSize: 0.85 + "rem", color: "var(--text-muted)" }}>
              {sorted[0]?.priceVerified && sorted[0]?.totalCost > 0 ? (
                <>
                  Best value: <strong style={{ color: "#22c55e" }}>{formatINR(sorted[0].totalCost)}</strong> at {sorted[0].platform.name}
                </>
              ) : (
                <>Live price not yet fetched — click <strong>⚡ Fetch Live Prices (Local PC)</strong> or <strong>Check Live Price ↗</strong> below</>
              )}
            </div>
          </div>
        </div>

        {/* Generic Medicine Banner Button */}
        {genericSub && (
          <button
            className="btn-primary"
            style={{
              background: "linear-gradient(135deg, #10b981, #059669)",
              padding: "8px 14px",
              fontSize: 13,
              borderRadius: 10,
              boxShadow: "0 2px 10px rgba(16,185,129,0.3)",
            }}
            onClick={() => setSelectedSubstitute(genericSub)}
          >
            🌿 Jan Aushadhi Salt: Save {genericSub.savingsPct}% ➔
          </button>
        )}
      </div>

      {/* Saved Historical Purchase Reference */}
      {currentItem.prevPurchase && (() => {
        const prev = currentItem.prevPurchase;
        const bestExact = sorted.find((r) => r.priceVerified && !r.specMismatch) || sorted[0];
        const bestNow = bestExact?.totalCost ?? 0;
        const isMultiItemTotal = /multi-item/i.test(prev.specification || "");
        const diff = prev.total - bestNow;
        return (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              padding: "10px 14px",
              borderRadius: 12,
              marginBottom: 14,
              background: diff >= 0 ? "rgba(34, 197, 94, 0.1)" : "rgba(245, 158, 11, 0.1)",
              border: diff >= 0 ? "1px solid rgba(34, 197, 94, 0.35)" : "1px solid rgba(245, 158, 11, 0.35)",
              fontSize: 13,
            }}
          >
            <div>
              <strong>📌 Saved Reference ({prev.platform}):</strong>{" "}
              {isMultiItemTotal ? "Order total was " : "You paid "}
              <strong>{formatINR(prev.total)}</strong> on {prev.date}
              {prev.orderId ? ` (Order #${prev.orderId})` : ""}.
            </div>
            {bestNow > 0 && !isMultiItemTotal && (
              <div style={{ fontWeight: 700, color: diff >= 0 ? "#22c55e" : "#fbbf24" }}>
                {diff > 0
                  ? `🎉 Today's best is ${formatINR(diff)} cheaper!`
                  : diff < 0
                  ? `⚠️ Today's best is ${formatINR(Math.abs(diff))} higher than your saved order`
                  : "✅ Same price as your saved order"}
              </div>
            )}
          </div>
        );
      })()}

      {/* Ambiguity / Form Warning */}
      {currentItem.results[0]?.productFormWarning && (
        <div className="ambiguity-banner">
          <span style={{ fontSize: 18 }}>⚠️</span>
          <div>
            <strong>Verify product packaging before buying:</strong> {currentItem.results[0].productFormWarning}
          </div>
        </div>
      )}

      {/* Collapsible Left Sort/Filter Pane + Compact Results Table */}
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        {!showFiltersPane ? (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowFiltersPane(true)}
            title="Expand Sort & Filter sidebar"
            style={{
              padding: "8px 10px",
              fontSize: 12,
              whiteSpace: "nowrap",
              flexShrink: 0,
              marginTop: 2,
            }}
          >
            🎛️ Sort &amp; Filters ▸
          </button>
        ) : (
          <aside
            style={{
              width: 215,
              flexShrink: 0,
              padding: "12px",
              borderRadius: 12,
              background: "var(--bg-card)",
              border: "1px solid var(--border-color)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>🎛️ Sort &amp; Filters</span>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 11, padding: "2px 7px" }}
                onClick={() => setShowFiltersPane(false)}
              >
                ◂ Hide
              </button>
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
              Sort By
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {SORT_FIELDS.map(({ field, label, icon, defaultDir }) => {
                const idx = sortCriteria.findIndex((c) => c.field === field);
                const isActive = idx !== -1;
                const criteria = isActive ? sortCriteria[idx] : null;
                return (
                  <button
                    key={field}
                    className={`sort-chip ${isActive ? "active" : ""}`}
                    style={{ justifyContent: "space-between", width: "100%" }}
                    onClick={() => {
                      setSortCriteria((prev) => {
                        const existing = prev.findIndex((c) => c.field === field);
                        if (existing === -1) {
                          return [...prev, { field, dir: defaultDir }];
                        } else {
                          const currentDir = prev[existing].dir;
                          if (currentDir === "asc") {
                            const updated = [...prev];
                            updated[existing] = { field, dir: "desc" };
                            return updated;
                          } else {
                            return prev.filter((c) => c.field !== field);
                          }
                        }
                      });
                    }}
                  >
                    <span>
                      {isActive && <span className="sort-priority" style={{ marginRight: 5 }}>{idx + 1}</span>}
                      {icon} {label}
                    </span>
                    {isActive && criteria && (
                      <span className="sort-dir-arrow">{criteria.dir === "asc" ? "↑" : "↓"}</span>
                    )}
                  </button>
                );
              })}
              {sortCriteria.length > 0 && (
                <button className="sort-clear-btn" onClick={() => setSortCriteria([])}>
                  ✕ Clear Sort
                </button>
              )}
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", marginTop: 4 }}>
              Filters
            </div>
            <label className="filter-chip" style={{ width: "100%", justifyContent: "flex-start" }}>
              <input
                type="checkbox"
                checked={filterFreeOnly}
                onChange={() => setFilterFreeOnly(!filterFreeOnly)}
              />
              <span>Free Delivery</span>
            </label>
            <label className="filter-chip" style={{ width: "100%", justifyContent: "flex-start" }}>
              <input
                type="checkbox"
                checked={filterInStockOnly}
                onChange={() => setFilterInStockOnly(!filterInStockOnly)}
              />
              <span>In Stock</span>
            </label>
            <label className="filter-chip" style={{ width: "100%", justifyContent: "space-between" }}>
              <span>Min Rating:</span>
              <input
                type="number"
                min="0"
                max="5"
                step="0.1"
                value={filterRatingMin}
                onChange={(e) => setFilterRatingMin(e.target.value)}
                style={{ width: 46 }}
              />
            </label>
          </aside>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Results Table */}
          <table className="results-table" style={{ fontSize: 12, width: "100%" }}>
        <thead>
          <tr>
            <th>Store / Platform</th>
            <th>Type</th>
            <th>Item Price</th>
            <th>Discount</th>
            <th>Delivery ({pincode})</th>
            <th>Total Cost</th>
            <th>Rating & Reviews</th>
            <th>Badges & Offers</th>
            <th>Select</th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((r, idx) => (
            <tr
              key={r.platform.id}
              className={idx === 0 && r.priceVerified && sortCriteria.length === 0 ? "best-row" : ""}
            >
              {/* Platform */}
              <td>
                <div className="platform-cell">
                  <div
                    className="platform-logo-circle"
                    style={{ background: (r.platform.color || "#3b82f6") + "22" }}
                  >
                    {r.platform.logo}
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <a
                        href={r.searchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="platform-link"
                        style={{ fontWeight: 600 }}
                        title={`Open ${r.platform.name} search page in new tab`}
                      >
                        {r.platform.name} ↗
                      </a>
                      {r.platform.isOwnerPortal && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: 999,
                            background: "rgba(16, 185, 129, 0.14)",
                            color: "#047857",
                            border: "1px solid rgba(16, 185, 129, 0.35)",
                            whiteSpace: "nowrap",
                          }}
                          title="Direct brand / manufacturer official portal"
                        >
                          Brand Official
                        </span>
                      )}
                      <button
                        type="button"
                        className="preview-pill-btn"
                        onMouseEnter={(e) => handleMouseEnter(e, r)}
                        onMouseLeave={handleMouseLeave}
                        onClick={(e) => {
                          e.stopPropagation();
                          setQuickDetailResult(r);
                        }}
                        style={{
                          fontSize: 11,
                          background: "rgba(59,130,246,0.12)",
                          color: "#3b82f6",
                          border: "1px solid rgba(59,130,246,0.3)",
                          padding: "2px 8px",
                          borderRadius: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                        title="Hover to view pricing breakdown and delivery without visiting store"
                      >
                        ℹ️ Info
                      </button>
                    </div>
                    <div className="platform-delivery">🚚 {r.platform.deliveryDays}</div>
                  </div>
                </div>
              </td>

              {r.inStock || r.priceVerified ? (
                <>
                  {/* Product Form */}
                  <td>
                    <span className="form-badge">{r.productForm}</span>
                  </td>

                  {/* Price */}
                  <td>
                    {r.priceVerified ? (
                      <>
                        <div className="price-cell">{formatINR(r.estimatedPrice)}</div>
                        {r.estimatedMrp > r.estimatedPrice && (
                          <div className="mrp-strike">MRP {formatINR(r.estimatedMrp)}</div>
                        )}
                        {r.liveTitle && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2, maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.liveTitle}>
                            {r.liveTitle}
                          </div>
                        )}
                        {r.liveOffer && (
                          <div style={{ fontSize: 10.5, color: "#fbbf24", fontWeight: 600, marginTop: 1 }}>
                            🏷️ {r.liveOffer}
                          </div>
                        )}
                        {r.priceSource === "user_pinned" && onPinPrice && (
                          <button
                            type="button"
                            onClick={() => {
                              setPinningKey(`${currentItem.id}::${r.platform.id}`);
                              setPinPriceInput(String(r.estimatedPrice));
                            }}
                            style={{
                              background: "none",
                              border: "none",
                              color: "var(--accent-primary)",
                              fontSize: 11,
                              cursor: "pointer",
                              padding: 0,
                              marginTop: 2,
                            }}
                          >
                            ✏️ Edit pinned price
                          </button>
                        )}
                        {r.priceInsight && (
                          <div className="sparkline-container" title="Price variation across recent scans">
                            {r.priceInsight.sparkline.map((val: number, i: number) => (
                              <div
                                key={i}
                                className={`sparkline-bar ${i === r.priceInsight!.sparkline.length - 1 ? "latest" : ""}`}
                                style={{ height: `${Math.max(12, val)}%` }}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    ) : storeStatusMap[r.platform.id] === "pending" ? (
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
                        <span className="spinner" style={{ width: 13, height: 13 }} />
                        <span>Checking…</span>
                      </div>
                    ) : (
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "nowrap" }}>
                        <a
                          href={r.searchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            color: "var(--accent-primary)",
                            fontWeight: 600,
                            fontSize: 12,
                            textDecoration: "none",
                            whiteSpace: "nowrap",
                          }}
                          title="Open store search page in a new tab"
                        >
                          Check ↗
                        </a>
                        {onPinPrice && pinningKey !== `${currentItem.id}::${r.platform.id}` && (
                          <button
                            type="button"
                            onClick={() => {
                              setPinningKey(`${currentItem.id}::${r.platform.id}`);
                              setPinPriceInput("");
                            }}
                            title="Pin live price manually"
                            style={{
                              fontSize: 11,
                              padding: "1px 6px",
                              borderRadius: 6,
                              border: "1px solid var(--border-accent)",
                              background: "rgba(59,130,246,0.08)",
                              color: "var(--accent-primary)",
                              cursor: "pointer",
                              fontWeight: 600,
                              lineHeight: 1.4,
                            }}
                          >
                            📌
                          </button>
                        )}
                      </div>
                    )}
                    {onPinPrice && pinningKey === `${currentItem.id}::${r.platform.id}` && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const val = Number(pinPriceInput);
                          if (val > 0) {
                            onPinPrice(currentItem.id, r.platform.id, val);
                            setPinningKey(null);
                            setPinPriceInput("");
                          }
                        }}
                        style={{ display: "flex", gap: 4, alignItems: "center", marginTop: 6 }}
                      >
                        <input
                          type="number"
                          min="1"
                          step="any"
                          placeholder="₹ Price"
                          value={pinPriceInput}
                          onChange={(e) => setPinPriceInput(e.target.value)}
                          autoFocus
                          style={{
                            width: 72,
                            padding: "3px 6px",
                            fontSize: 12,
                            borderRadius: 6,
                            border: "1px solid var(--border-accent)",
                            background: "var(--bg-primary)",
                            color: "var(--text-primary)",
                          }}
                        />
                        <button
                          type="submit"
                          style={{
                            padding: "3px 7px",
                            fontSize: 11,
                            borderRadius: 6,
                            border: "none",
                            background: "#22c55e",
                            color: "#fff",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setPinningKey(null)}
                          style={{
                            padding: "3px 6px",
                            fontSize: 11,
                            borderRadius: 6,
                            border: "1px solid var(--border)",
                            background: "transparent",
                            color: "var(--text-muted)",
                            cursor: "pointer",
                          }}
                        >
                          ✕
                        </button>
                      </form>
                    )}
                  </td>

                  {/* Discount */}
                  <td>
                    {r.priceVerified ? (
                      <span className="discount-pct">-{r.discount}%</span>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>—</span>
                    )}
                  </td>

                  {/* Delivery */}
                  <td>
                    {r.deliveryCharge === 0 ? (
                      <span className="delivery-free">FREE</span>
                    ) : (
                      <span className="delivery-paid">{formatINR(r.deliveryCharge)}</span>
                    )}
                  </td>

                  {/* Total */}
                  <td className="total-cell">
                    {r.priceVerified ? (
                      formatINR(r.totalCost)
                    ) : (
                      <span style={{ color: "var(--text-muted)", fontSize: 12, fontWeight: 500 }}>
                        Verify on site
                      </span>
                    )}
                  </td>

                  {/* Rating & Reviews */}
                  <td>
                    <div className="rating-cell">
                      <span className="stars">{renderStars(r.rating)}</span>
                      <span>{r.rating}</span>
                    </div>
                    <div className="review-count">({r.reviewCount.toLocaleString("en-IN")} reviews)</div>
                    <div className="review-bar-wrap">
                      <div className="review-bar-track">
                        <div className="review-bar-fill" style={{ width: `${r.positiveReviews}%` }} />
                      </div>
                      <span className="review-bar-pct">{r.positiveReviews}% 👍</span>
                    </div>
                    {r.aiSummary && (
                      <div className="ai-review-summary" title="AI Review Summary">
                        <span>✨</span> {r.aiSummary}
                      </div>
                    )}
                  </td>

                  {/* Badges & Special Offers */}
                  <td>
                    {r.badge && (
                      <span
                        className={`result-badge ${
                          (r.badge.includes("Value") || r.badge.includes("Verified"))
                            ? "badge-best"
                            : r.badge.includes("Fast")
                            ? "badge-fastest"
                            : "badge-rated"
                        }`}
                        title={
                          r.specMismatch
                            ? `Spec mismatch: ${r.specNote || "Pack size, weight, or strength differs from your query"}`
                            : r.liveTitle || r.badge
                        }
                        style={{ cursor: r.specMismatch ? "help" : undefined }}
                      >
                        {r.badge}
                      </span>
                    )}
                    {r.platform.specialOffer && (
                      <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 4 }}>
                        {r.platform.specialOffer}
                      </div>
                    )}
                    <button
                      className="btn-secondary"
                      style={{ padding: "3px 8px", fontSize: 10, marginTop: 6 }}
                      onClick={() => onRecordPurchase(currentItem, r)}
                      title="Record this purchase in your history tracker"
                    >
                      + Bought
                    </button>
                  </td>

                  {/* Add to Cart Selection */}
                  <td>
                    {!r.inStock && (
                      <div style={{ fontSize: 10, color: "#f87171", fontWeight: 700, marginBottom: 4 }}>
                        Out of Stock
                      </div>
                    )}
                    <input
                      type="checkbox"
                      checked={!!cartSelections[`${r.platform.id}-${currentItem.id}`]}
                      onChange={() =>
                        onToggleCartSelection(`${r.platform.id}-${currentItem.id}`, r, currentItem)
                      }
                      style={{ width: 18, height: 18, accentColor: "var(--accent-primary)", cursor: "pointer" }}
                      title="Add to cart for export"
                    />
                  </td>
                </>
              ) : (
                <td colSpan={8} style={{ textAlign: "center", color: "var(--text-muted)", fontStyle: "italic" }}>
                  Currently out of stock on {r.platform.name}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
        </div>
      </div>

      {/* Floating Selection Bar */}
      {selectedCount > 0 && (
        <div
          style={{
            position: "sticky",
            bottom: 20,
            zIndex: 90,
            background: "var(--bg-card)",
            border: "1px solid var(--border-accent)",
            borderRadius: 16,
            padding: "12px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            boxShadow: "0 10px 30px rgba(0,0,0,0.3)",
            marginTop: 16,
          }}
        >
          <div>
            <strong style={{ color: "var(--accent-primary)" }}>{selectedCount}</strong> items selected in your comparative cart
          </div>
          <button className="btn-primary" style={{ padding: "8px 18px", fontSize: 13 }} onClick={onExportCsv}>
            📥 Export Selected Cart to CSV
          </button>
        </div>
      )}

      {/* Floating Hover Details Card */}
      {hoveredCard && (
        <div
          onMouseEnter={clearHoverTimer}
          onMouseLeave={handleMouseLeave}
          style={{
            position: "fixed",
            left: Math.min(hoveredCard.x, typeof window !== "undefined" ? window.innerWidth - 380 : 500),
            top: Math.min(hoveredCard.y, typeof window !== "undefined" ? window.innerHeight - 440 : 400),
            width: 360,
            background: "var(--bg-card, #1e293b)",
            border: "1px solid rgba(255, 255, 255, 0.15)",
            borderRadius: 16,
            padding: 18,
            boxShadow: "0 20px 40px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.1)",
            zIndex: 9999,
            backdropFilter: "blur(16px)",
            pointerEvents: "auto",
            color: "var(--text-primary, #f8fafc)",
            fontSize: 13,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 24 }}>{hoveredCard.result.platform.logo}</span>
              <div>
                <strong style={{ fontSize: 15 }}>{hoveredCard.result.platform.name}</strong>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>📍 Delivering to {pincode}</div>
              </div>
            </div>
            <span style={{ fontSize: 11, padding: "3px 8px", background: "rgba(34,197,94,0.15)", color: "#22c55e", borderRadius: 10, fontWeight: 700 }}>
              {hoveredCard.result.inStock ? "🟢 In Stock" : "🔴 Out of Stock"}
            </span>
          </div>

          <div style={{ background: "rgba(0,0,0,0.2)", borderRadius: 10, padding: "10px 12px", marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
              <span style={{ color: "var(--text-muted)" }}>Item Price:</span>
              {hoveredCard.result.priceVerified ? (
                <strong style={{ fontSize: 15, color: "#22c55e" }}>{formatINR(hoveredCard.result.estimatedPrice)}</strong>
              ) : (
                <span style={{ color: "#fbbf24", fontWeight: 600 }}>Check on {hoveredCard.result.platform.name} ↗</span>
              )}
            </div>
            {hoveredCard.result.priceVerified && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span style={{ color: "var(--text-muted)" }}>MRP:</span>
                  <span style={{ textDecoration: "line-through", color: "var(--text-muted)" }}>{formatINR(hoveredCard.result.estimatedMrp)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span style={{ color: "var(--text-muted)" }}>Discount:</span>
                  <span style={{ color: "#38bdf8", fontWeight: 600 }}>{hoveredCard.result.discount}% OFF</span>
                </div>
              </>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 6, marginTop: 4 }}>
              <span>Delivery Fee ({pincode}):</span>
              <strong>{hoveredCard.result.deliveryCharge === 0 ? "FREE" : formatINR(hoveredCard.result.deliveryCharge)}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
              <strong>Total Delivered:</strong>
              <strong style={{ fontSize: 16, color: hoveredCard.result.priceVerified ? "#22c55e" : "var(--text-muted)" }}>
                {hoveredCard.result.priceVerified ? formatINR(hoveredCard.result.totalCost) : "Verify live"}
              </strong>
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 2 }}>⚡ Delivery Promise:</div>
            <div style={{ fontWeight: 600 }}>🚚 {hoveredCard.result.platform.deliveryDays}</div>
          </div>

          {hoveredCard.result.platform.specialOffer && (
            <div style={{ background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: 8, padding: "6px 10px", marginBottom: 10, color: "#fbbf24", fontSize: 12 }}>
              🏷️ <strong>Store Offer:</strong> {hoveredCard.result.platform.specialOffer}
            </div>
          )}

          {hoveredCard.result.aiSummary && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", fontStyle: "italic", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: 8 }}>
              ✨ &ldquo;{hoveredCard.result.aiSummary}&rdquo;
            </div>
          )}
        </div>
      )}

      {/* Quick Detail Modal (Clickable preview) */}
      {quickDetailResult && (
        <div
          className="modal-backdrop"
          onClick={() => setQuickDetailResult(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(6px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--bg-card, #1e293b)",
              borderRadius: 20,
              maxWidth: 520,
              width: "100%",
              padding: 24,
              border: "1px solid var(--border)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
              color: "var(--text-primary)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div
                  className="platform-logo-circle"
                  style={{ background: (quickDetailResult.platform.color || "#3b82f6") + "22", width: 44, height: 44, fontSize: 24 }}
                >
                  {quickDetailResult.platform.logo}
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 18 }}>{quickDetailResult.platform.name}</h3>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    📍 Live delivery estimate for Pincode {pincode}
                  </div>
                </div>
              </div>
              <button
                className="btn-secondary"
                style={{ borderRadius: "50%", width: 32, height: 32, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, fontSize: 15, flexShrink: 0 }}
                onClick={() => setQuickDetailResult(null)}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: 14, background: "rgba(255,255,255,0.03)", borderRadius: 12, marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>
                {currentItem.normalized}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="form-badge">{quickDetailResult.productForm}</span>
                <span style={{ fontSize: 12, color: "#22c55e", fontWeight: 600 }}>
                  {quickDetailResult.inStock ? "🟢 In Stock" : "🔴 Out of Stock"}
                </span>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 16 }}>
              <div style={{ padding: 12, background: "rgba(0,0,0,0.15)", borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Item Price</div>
                {quickDetailResult.priceVerified ? (
                  <>
                    <div style={{ fontSize: 18, fontWeight: 700, color: "#22c55e" }}>
                      {formatINR(quickDetailResult.estimatedPrice)}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", textDecoration: "line-through" }}>
                      MRP {formatINR(quickDetailResult.estimatedMrp)} ({quickDetailResult.discount}% off)
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 14, fontWeight: 700, color: "#fbbf24", marginTop: 4 }}>
                    Verify on {quickDetailResult.platform.name} ↗
                  </div>
                )}
              </div>

              <div style={{ padding: 12, background: "rgba(0,0,0,0.15)", borderRadius: 10 }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Delivery Fee ({pincode})</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>
                  {quickDetailResult.deliveryCharge === 0 ? "FREE" : formatINR(quickDetailResult.deliveryCharge)}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  🚚 {quickDetailResult.platform.deliveryDays}
                </div>
              </div>
            </div>

            <div style={{ padding: "12px 14px", background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: 12, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 600 }}>Total Payable:</span>
              <span style={{ fontSize: 20, fontWeight: 800, color: quickDetailResult.priceVerified ? "#22c55e" : "var(--text-muted)" }}>
                {quickDetailResult.priceVerified ? formatINR(quickDetailResult.totalCost) : "Check Live Site"}
              </span>
            </div>

            {quickDetailResult.platform.specialOffer && (
              <div style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: 10, padding: "10px 14px", marginBottom: 16, color: "#fbbf24", fontSize: 13 }}>
                🏷️ <strong>Store Offer:</strong> {quickDetailResult.platform.specialOffer}
              </div>
            )}

            {genericSub && (
              <div style={{ background: "rgba(16,185,129,0.1)", border: "1px solid rgba(16,185,129,0.3)", borderRadius: 10, padding: "10px 14px", marginBottom: 16, fontSize: 12 }}>
                🌿 <strong>Jan Aushadhi Generic Alternative:</strong> {genericSub.janAushadhiName}
                <div style={{ marginTop: 2, color: "#10b981", fontWeight: 700 }}>
                  Save {genericSub.savingsPct}% • Generic Price: ₹{genericSub.genericPrice} (vs ₹{genericSub.brandedPrice} branded)
                </div>
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
              <button
                className="btn-primary"
                style={{ flex: 1, padding: "10px 16px" }}
                onClick={() => {
                  onToggleCartSelection(`${quickDetailResult.platform.id}-${currentItem.id}`, quickDetailResult, currentItem);
                  setQuickDetailResult(null);
                }}
              >
                🛒 Add to WiseShopper Cart
              </button>
              <a
                href={quickDetailResult.searchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary"
                style={{ padding: "10px 16px", textDecoration: "none", display: "inline-flex", alignItems: "center" }}
              >
                Open Site ↗
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Generic Medicine Substitute Modal */}
      <GenericSubstituteModal
        substitute={selectedSubstitute}
        onClose={() => setSelectedSubstitute(null)}
        onSelectGeneric={onSearchGeneric}
      />
    </div>
  );
};
