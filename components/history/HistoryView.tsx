"use client";

import React, { useState } from "react";
import { PurchaseRecord, downloadHistoryCSV } from "@/lib/history-tracker";

interface HistoryViewProps {
  history: PurchaseRecord[];
  onOpenDMartSync: () => void;
  onDeleteRecord: (id: string) => void;
}

function formatINR(n: number) {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  onOpenDMartSync,
  onDeleteRecord,
}) => {
  const [filterText, setFilterText] = useState("");
  const [dmartOnly, setDmartOnly] = useState(false);

  const dmartCount = history.filter((r) =>
    (r.platform || "").toLowerCase().includes("dmart")
  ).length;

  const filtered = history.filter((rec) => {
    if (dmartOnly && !(rec.platform || "").toLowerCase().includes("dmart")) {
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
            Saved local reference of all your past orders ({dmartCount} from DMart Ready)
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            className="btn-primary"
            style={{ padding: "6px 14px", fontSize: 12 }}
            onClick={onOpenDMartSync}
          >
            🏬 Sync DMart Orders
          </button>
          {dmartCount > 0 && (
            <button
              className={dmartOnly ? "btn-primary" : "btn-secondary"}
              style={{ padding: "6px 12px", fontSize: 12 }}
              onClick={() => setDmartOnly((v) => !v)}
            >
              🏬 DMart Only ({dmartCount})
            </button>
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
          <button className="btn-primary" onClick={onOpenDMartSync}>
            🏬 Connect & Extract DMart Orders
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
              {rec.platform.toLowerCase().includes("dmart")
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
                {rec.source === "dmart_sync" && (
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
                    Saved DMart Ref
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
