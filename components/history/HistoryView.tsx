"use client";

import React, { useState } from "react";
import { PurchaseRecord, downloadHistoryCSV } from "@/lib/history-tracker";
import type { OrderPlatform } from "@/app/api/platform-orders/route";

interface HistoryViewProps {
  history: PurchaseRecord[];
  onOpenOrderSync: (platform?: OrderPlatform) => void;
  onDeleteRecord: (id: string) => void;
}

function formatINR(n: number) {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

const HISTORY_PLATFORMS = [
  { id: "amazon", label: "Amazon", icon: "🛒" },
  { id: "flipkart", label: "Flipkart", icon: "🛍️" },
  { id: "dmart", label: "DMart", icon: "🏬" },
  { id: "medplus", label: "MedPlus", icon: "🩺" },
  { id: "davaindia", label: "DavaIndia", icon: "💊" },
] as const;

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  onOpenOrderSync,
  onDeleteRecord,
}) => {
  const [filterText, setFilterText] = useState("");
  const [platformFilter, setPlatformFilter] = useState<
    "all" | "amazon" | "flipkart" | "dmart" | "medplus" | "davaindia"
  >("all");

  const platformCounts = Object.fromEntries(
    HISTORY_PLATFORMS.map((p) => [
      p.id,
      history.filter((r) => (r.platform || "").toLowerCase().includes(p.id)).length,
    ])
  ) as Record<(typeof HISTORY_PLATFORMS)[number]["id"], number>;

  const filtered = history.filter((rec) => {
    const plat = (rec.platform || "").toLowerCase();
    if (platformFilter !== "all" && !plat.includes(platformFilter)) {
      return false;
    }
    return (
      rec.item.toLowerCase().includes(filterText.toLowerCase()) ||
      rec.platform.toLowerCase().includes(filterText.toLowerCase()) ||
      (rec.orderId || "").toLowerCase().includes(filterText.toLowerCase())
    );
  });

  return (
    <section className="history-section">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 20,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <div className="results-title">📋 Purchase & Savings History</div>
          <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
            Saved local reference of your past orders (
            {HISTORY_PLATFORMS.map((p) => `${p.label}: ${platformCounts[p.id]}`).join(" • ")})
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            className="btn-primary"
            style={{ padding: "6px 14px", fontSize: 12 }}
            onClick={() => onOpenOrderSync("amazon")}
          >
            🔗 Sync Orders (Amazon / Flipkart / MedPlus / DavaIndia)
          </button>
          <button
            className={platformFilter === "all" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() => setPlatformFilter("all")}
          >
            All ({history.length})
          </button>
          {HISTORY_PLATFORMS.map((p) =>
            platformCounts[p.id] > 0 ? (
              <button
                key={p.id}
                className={platformFilter === p.id ? "btn-primary" : "btn-secondary"}
                style={{ padding: "6px 10px", fontSize: 12 }}
                onClick={() => setPlatformFilter((v) => (v === p.id ? "all" : p.id))}
              >
                {p.icon} {p.label} ({platformCounts[p.id]})
              </button>
            ) : null
          )}
          {history.length > 0 && (
            <input
              type="text"
              placeholder="Filter history..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              className="manual-input"
              style={{ width: 150, padding: "6px 12px", fontSize: 12 }}
            />
          )}
          <button className="btn-secondary" onClick={downloadHistoryCSV}>
            📥 Download CSV
          </button>
        </div>
      </div>

      {history.length === 0 ? (
        <div style={{ textAlign: "center", padding: "60px 20px", color: "var(--text-muted)" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📭</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)" }}>
            No purchases recorded yet.
          </div>
          <div style={{ fontSize: 13, marginTop: 8, marginBottom: 18 }}>
            Sync your older DMart orders or click &ldquo;+ Bought&rdquo; on any item in search results to build your saved reference!
          </div>
          <button className="btn-primary" onClick={() => onOpenOrderSync("amazon")}>
            🔗 Connect & Sync Amazon / Flipkart / DMart
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 20px", color: "var(--text-muted)" }}>
          No records matching &ldquo;{filterText}&rdquo;.
        </div>
      ) : (
        filtered.map((rec) => (
          <div key={rec.id} className="history-card">
            <div className="history-icon">
              {rec.platform.toLowerCase().includes("amazon")
                ? "🛒"
                : rec.platform.toLowerCase().includes("flipkart")
                ? "🛍️"
                : rec.platform.toLowerCase().includes("medplus")
                ? "🩺"
                : rec.platform.toLowerCase().includes("davaindia")
                ? "💊"
                : rec.platform.toLowerCase().includes("dmart")
                ? "🏬"
                : rec.category === "medicines"
                ? "💊"
                : rec.category === "grocery"
                ? "🧺"
                : "📦"}
            </div>
            <div className="history-info">
              <div className="history-name">
                {rec.item}
                {(rec.source === "dmart_sync" ||
                  rec.source === "amazon_sync" ||
                  rec.source === "flipkart_sync" ||
                  rec.source === "medplus_sync" ||
                  rec.source === "davaindia_sync") && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 10,
                      padding: "1px 6px",
                      borderRadius: 8,
                      background: "rgba(34, 197, 94, 0.15)",
                      color: "#22c55e",
                      border: "1px solid rgba(34, 197, 94, 0.3)",
                      fontWeight: 600,
                    }}
                  >
                    {rec.source === "amazon_sync"
                      ? "Saved Amazon Ref"
                      : rec.source === "flipkart_sync"
                      ? "Saved Flipkart Ref"
                      : rec.source === "medplus_sync"
                      ? "Saved MedPlus Ref"
                      : rec.source === "davaindia_sync"
                      ? "Saved DavaIndia Ref"
                      : "Saved DMart Ref"}
                  </span>
                )}
              </div>
              <div className="history-meta">
                {rec.platform} • {rec.date}
                {rec.orderId ? ` • Order #${rec.orderId}` : ""} • Pincode: {rec.pincode} • {rec.payment_method}
                {rec.points_earned > 0 && (
                  <span style={{ color: "#fbbf24", marginLeft: 6 }}>
                    • ⭐ {rec.points_earned} pts
                  </span>
                )}
              </div>
            </div>
            <div className="history-price">
              <div className="history-total">{formatINR(rec.total)}</div>
              <div className="history-saved">Saved {formatINR(rec.savings)}</div>
            </div>
            {rec.link && (
              <a
                className="open-btn"
                href={rec.link}
                target="_blank"
                rel="noopener noreferrer"
                style={{ marginLeft: 8 }}
              >
                Reorder ↗
              </a>
            )}
            <button
              className="item-remove"
              style={{ marginLeft: 6 }}
              onClick={() => onDeleteRecord(rec.id)}
              title="Remove from saved history"
            >
              ✕
            </button>
          </div>
        ))
      )}
    </section>
  );
};
