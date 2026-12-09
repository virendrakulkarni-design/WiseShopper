"use client";

import React, { useState, useRef } from "react";
import Papa from "papaparse";
import { importPurchases, PurchaseRecord } from "@/lib/history-tracker";
import type { ExtractedDMartItem } from "@/app/api/dmart-orders/route";

interface DMartSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  pincode: string;
  onOrdersSynced: (updatedHistory: PurchaseRecord[]) => void;
  showToast: (msg: string) => void;
}

const DMART_CONSOLE_SCRIPT = `(() => {
  const out = [];
  const cards = document.querySelectorAll('[class*="order"], [data-testid*="order"], tr, li');
  cards.forEach((el) => {
    const txt = (el.innerText || "").trim();
    if (txt.length > 10 && txt.length < 600 && /(?:₹|Rs\\.?)/i.test(txt)) {
      out.push(txt);
    }
  });
  const textPayload = out.length > 0 ? out.join("\\n---\\n") : document.body.innerText;
  copy(textPayload);
  console.log("✅ WiseShopper copied DMart order text (" + textPayload.length + " chars) to clipboard! Paste it back in WiseShopper.");
})();`;

export const DMartSyncModal: React.FC<DMartSyncModalProps> = ({
  isOpen,
  onClose,
  pincode,
  onOrdersSynced,
  showToast,
}) => {
  const [activeTab, setActiveTab] = useState<"browser" | "image" | "file">("browser");
  const [rawInput, setRawInput] = useState("");
  const [isExtracting, setIsExtracting] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedDMartItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<Record<number, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(DMART_CONSOLE_SCRIPT);
      showToast("📋 Extractor script copied! Paste in DevTools Console on dmart.in");
    } catch {
      showToast("⚠️ Could not copy automatically. Please copy from the code box.");
    }
  };

  const selectAllItems = (items: ExtractedDMartItem[]) => {
    const map: Record<number, boolean> = {};
    items.forEach((_, i) => {
      map[i] = true;
    });
    setSelectedIdx(map);
  };

  const handleExtractText = async () => {
    if (!rawInput.trim()) return;
    setIsExtracting(true);
    setErrorMsg(null);
    setExtracted([]);

    try {
      const trimmed = rawInput.trim();
      const mode = trimmed.startsWith("[") || trimmed.startsWith("{") ? "json" : "text";
      const res = await fetch("/api/dmart-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, content: trimmed, pincode }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to extract orders");
      }
      const items: ExtractedDMartItem[] = data.items || [];
      if (items.length === 0) {
        setErrorMsg("No order items detected. Try copying the order details block or uploading a screenshot.");
      } else {
        setExtracted(items);
        selectAllItems(items);
        showToast(`✅ Extracted ${items.length} DMart order item(s)!`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Extraction failed");
    } finally {
      setIsExtracting(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = reader.result as string;
      setPreviewImg(base64);
      setIsExtracting(true);
      setErrorMsg(null);
      setExtracted([]);
      try {
        const res = await fetch("/api/dmart-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "image",
            content: base64,
            mimeType: file.type || "image/jpeg",
            pincode,
          }),
        });
        const data = await res.json();
        const items: ExtractedDMartItem[] = data.items || [];
        if (items.length === 0) {
          setErrorMsg("Could not read items from this image. Try a clearer screenshot of your DMart order.");
        } else {
          setExtracted(items);
          selectAllItems(items);
          showToast(`📸 Extracted ${items.length} items from DMart screenshot!`);
        }
      } catch {
        setErrorMsg("Failed to scan DMart receipt image.");
      } finally {
        setIsExtracting(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = String(reader.result || "");
      if (file.name.endsWith(".json")) {
        setRawInput(text);
        setActiveTab("browser");
        return;
      }
      const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
      const items: ExtractedDMartItem[] = (parsed.data || [])
        .map((row) => ({
          item: row.item || row.name || row.Product || "",
          specification: row.specification || row.pack || "DMart Ready",
          price: Math.round(Number(row.price || row.total || 0)),
          mrp: Math.round(Number(row.mrp || row.price || 0)),
          savings: Math.max(0, Math.round(Number(row.mrp || 0) - Number(row.price || 0))),
          date: row.date || new Date().toISOString().slice(0, 10),
          orderId: row.orderId || undefined,
          category: row.category || "grocery",
        }))
        .filter((r) => r.item.trim().length > 1);

      if (items.length === 0) {
        setErrorMsg("No valid rows found in CSV. Expected columns like item, price, mrp, date.");
      } else {
        setExtracted(items);
        selectAllItems(items);
        showToast(`📄 Loaded ${items.length} rows from CSV!`);
      }
    };
    reader.readAsText(file);
  };

  const handleSaveToHistory = () => {
    const chosen = extracted.filter((_, idx) => selectedIdx[idx]);
    if (chosen.length === 0) return;

    const toSave = chosen.map((it) => ({
      date: it.date,
      item: it.item,
      specification: it.specification || "DMart Ready Order",
      platform: "DMart Ready",
      price: it.price,
      delivery: 0,
      total: it.price,
      mrp: it.mrp || it.price,
      savings: it.savings || Math.max(0, (it.mrp || it.price) - it.price),
      rating: 4.5,
      link: `https://www.dmart.in/search?q=${encodeURIComponent(it.item)}`,
      category: it.category || "grocery",
      points_earned: Math.floor(it.price * 0.01),
      pincode,
      payment_method: "DMart Sync",
      orderId: it.orderId,
      source: "dmart_sync" as const,
    }));

    const res = importPurchases(toSave);
    onOrdersSynced(res.records);
    showToast(
      `🏬 Saved ${res.added} DMart item(s) permanently${res.skipped > 0 ? ` (${res.skipped} duplicate skipped)` : ""}!`
    );
    setExtracted([]);
    setRawInput("");
    setPreviewImg(null);
    onClose();
  };

  const selectedCount = extracted.filter((_, i) => selectedIdx[i]).length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 640, maxHeight: "90vh", overflowY: "auto" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <div className="modal-title" style={{ margin: 0 }}>
            🏬 Connect & Sync DMart Orders
          </div>
          <button className="item-remove" style={{ fontSize: 20 }} onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 14 }}>
          Extract your past DMart Ready orders and save them permanently so WiseShopper always compares new prices against what you paid before.
        </div>

        {/* Mode Tabs */}
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <button
            className={activeTab === "browser" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "6px 12px", fontSize: 12 }}
            onClick={() => setActiveTab("browser")}
          >
            🌐 From DMart Website
          </button>
          <button
            className={activeTab === "image" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "6px 12px", fontSize: 12 }}
            onClick={() => setActiveTab("image")}
          >
            📸 Screenshot / Bill Photo
          </button>
          <button
            className={activeTab === "file" ? "btn-primary" : "btn-secondary"}
            style={{ padding: "6px 12px", fontSize: 12 }}
            onClick={() => setActiveTab("file")}
          >
            📄 CSV / JSON File
          </button>
        </div>

        {/* TAB 1: BROWSER / WEBSITE */}
        {activeTab === "browser" && (
          <div>
            <div
              style={{
                background: "rgba(34, 197, 94, 0.08)",
                border: "1px solid rgba(34, 197, 94, 0.25)",
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
                fontSize: 12,
                lineHeight: 1.6,
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>How to extract from your logged-in DMart account:</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <a
                  href="https://www.dmart.in/orders"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary"
                  style={{ padding: "5px 12px", fontSize: 12, textDecoration: "none" }}
                >
                  1. Open DMart My Orders ↗
                </a>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: "5px 12px", fontSize: 12 }}
                  onClick={handleCopyScript}
                >
                  📋 Copy 1-Click Extractor Script
                </button>
              </div>
              <div style={{ color: "var(--text-muted)" }}>
                On your DMart Orders tab: either press <strong>Ctrl+A</strong> then <strong>Ctrl+C</strong> to copy the order page, or paste the Extractor Script in DevTools Console (<code>F12</code> → Console). Then paste below:
              </div>
            </div>

            <textarea
              rows={5}
              className="manual-input"
              style={{
                width: "100%",
                height: 120,
                resize: "vertical",
                fontFamily: "inherit",
                padding: 12,
                borderRadius: 12,
                fontSize: 12,
              }}
              placeholder={
                "Paste DMart order text or JSON here...\nExample:\nOrder #DM94821 - 12 Oct 2026\nAashirvaad Shudh Chakki Atta 5kg  ₹245  MRP ₹290\nFortune Sunlite Refined Sunflower Oil 1L  ₹132  MRP ₹165"
              }
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
            />

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
              <button
                className="btn-primary"
                style={{ padding: "8px 16px", fontSize: 13 }}
                disabled={!rawInput.trim() || isExtracting}
                onClick={handleExtractText}
              >
                {isExtracting ? "⏳ Extracting Orders..." : "🔍 Extract DMart Orders"}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: SCREENSHOT / BILL */}
        {activeTab === "image" && (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleImageUpload}
            />
            <div
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: "2px dashed var(--border)",
                borderRadius: 14,
                padding: "28px 16px",
                textAlign: "center",
                cursor: "pointer",
                background: "rgba(255,255,255,0.02)",
              }}
            >
              {previewImg ? (
                <img
                  src={previewImg}
                  alt="DMart Receipt"
                  style={{ maxHeight: 160, borderRadius: 8, margin: "0 auto 10px" }}
                />
              ) : (
                <div style={{ fontSize: 36, marginBottom: 8 }}>🧾</div>
              )}
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {isExtracting
                  ? "⏳ Scanning DMart order screenshot..."
                  : "Click to upload DMart Order Screenshot or Store Receipt"}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                Supports PNG, JPG, WEBP
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: CSV / JSON FILE */}
        {activeTab === "file" && (
          <div>
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,.json"
              style={{ display: "none" }}
              onChange={handleCsvUpload}
            />
            <div
              onClick={() => csvInputRef.current?.click()}
              style={{
                border: "2px dashed var(--border)",
                borderRadius: 14,
                padding: "28px 16px",
                textAlign: "center",
                cursor: "pointer",
              }}
            >
              <div style={{ fontSize: 36, marginBottom: 8 }}>📄</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                Click to import a DMart CSV or JSON order export
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                Columns supported: item, price, mrp, date, orderId, category
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              marginTop: 12,
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(239, 68, 68, 0.12)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              color: "#f87171",
              fontSize: 12,
            }}
          >
            ⚠️ {errorMsg}
          </div>
        )}

        {/* EXTRACTED ITEMS PREVIEW */}
        {extracted.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>
                Extracted {extracted.length} Item(s) ({selectedCount} selected)
              </strong>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Duplicates will be skipped automatically
              </span>
            </div>

            <div
              style={{
                maxHeight: 210,
                overflowY: "auto",
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: 8,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              {extracted.map((it, idx) => (
                <label
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "6px 8px",
                    borderRadius: 8,
                    background: selectedIdx[idx] ? "rgba(34, 197, 94, 0.08)" : "transparent",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!!selectedIdx[idx]}
                    onChange={() =>
                      setSelectedIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))
                    }
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{it.item}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {it.date} {it.orderId ? `• #${it.orderId}` : ""} • {it.category}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontWeight: 700, color: "#22c55e" }}>₹{it.price}</div>
                    {it.mrp > it.price && (
                      <div style={{ fontSize: 10, color: "var(--text-muted)", textDecoration: "line-through" }}>
                        MRP ₹{it.mrp}
                      </div>
                    )}
                  </div>
                </label>
              ))}
            </div>

            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button
                className="btn-secondary"
                style={{ flex: 1, justifyContent: "center" }}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                className="btn-primary"
                style={{ flex: 2, justifyContent: "center" }}
                disabled={selectedCount === 0}
                onClick={handleSaveToHistory}
              >
                💾 Save {selectedCount} Order(s) as Saved Data
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
