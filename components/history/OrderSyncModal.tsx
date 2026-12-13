"use client";

import React, { useState, useRef, useEffect } from "react";
import Papa from "papaparse";
import {
  importPurchases,
  PurchaseRecord,
  getSyncCheckpoint,
  updateSyncCheckpoint,
  SyncCheckpoint,
} from "@/lib/history-tracker";
import type { ExtractedOrderItem, OrderPlatform } from "@/app/api/platform-orders/route";

interface OrderSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  pincode: string;
  onOrdersSynced: (updatedHistory: PurchaseRecord[]) => void;
  showToast: (msg: string) => void;
  initialPlatform?: OrderPlatform;
}

const buildGenericScript = (label: string, selector: string) => `(() => {
  const out = [];
  document.querySelectorAll('${selector}').forEach((el) => {
    const txt = (el.innerText || "").trim();
    if (txt.length > 10 && txt.length < 800 && /(?:₹|Rs\\.?)/i.test(txt)) out.push(txt);
  });
  const textPayload = out.length > 0 ? out.join("\\n---\\n") : document.body.innerText;
  copy(textPayload);
  console.log("✅ WiseShopper copied ${label} order text (" + textPayload.length + " chars)!");
})();`;

const PLATFORM_META: Record<
  OrderPlatform,
  {
    label: string;
    icon: string;
    displayName: string;
    ordersUrl: string;
    sourceTag: "amazon_sync" | "flipkart_sync" | "dmart_sync" | "medplus_sync" | "davaindia_sync";
    accent: string;
    script: string;
    csvHint: string;
  }
> = {
  amazon: {
    label: "Amazon",
    icon: "🛒",
    displayName: "Amazon",
    ordersUrl: "https://www.amazon.in/your-orders/orders",
    sourceTag: "amazon_sync",
    accent: "#f59e0b",
    csvHint: "Supports Amazon's official 'Request My Data' CSV (Retail.OrderHistory.*.csv) or any orders CSV/JSON.",
    script: `(() => {
  const items = [];
  document.querySelectorAll('.order-card, .js-order-card, [data-component="orderCard"]').forEach((card) => {
    const txt = card.innerText || '';
    const oid = (txt.match(/\\d{3}-\\d{7}-\\d{7}/) || [])[0] || '';
    const date = (txt.match(/\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4}/) || [])[0] || '';
    const price = Number(((txt.match(/(?:₹|Rs\\.?)\\s*([\\d,]+(?:\\.\\d{1,2})?)/i) || [])[1] || '0').replace(/,/g, ''));
    card.querySelectorAll("a[href*='/dp/'], a[href*='/gp/product/'], .yohtmlc-product-title").forEach((a) => {
      const name = (a.textContent || '').replace(/\\s+/g, ' ').trim();
      if (name.length > 3) items.push({ item: name, price, date, orderId: oid, platform: 'Amazon' });
    });
  });
  const payload = items.length ? JSON.stringify(items, null, 2) : document.body.innerText;
  copy(payload);
  console.log('✅ WiseShopper copied ' + (items.length || 'page text') + ' Amazon orders! Paste back in WiseShopper.');
})();`,
  },
  flipkart: {
    label: "Flipkart",
    icon: "🛍️",
    displayName: "Flipkart",
    ordersUrl: "https://www.flipkart.com/account/orders",
    sourceTag: "flipkart_sync",
    accent: "#3b82f6",
    csvHint: "Upload any Flipkart orders CSV/JSON with item name, price, and order date.",
    script: `(() => {
  const items = [];
  document.querySelectorAll("a[href*='/order_details'], a[href*='order_id=']").forEach((a) => {
    const txt = (a.innerText || '').trim();
    if (!/(?:₹|Rs\\.?)\\s*\\d+/.test(txt)) return;
    const lines = txt.split(/\\n/).map((l) => l.trim()).filter(Boolean);
    const title = lines.find((l) => l.length >= 6 && !/^(Delivered|Cancelled|Returned|₹|Rs\\.?|OD\\d+|Color:|Size:)/i.test(l));
    if (!title) return;
    const price = Number(((txt.match(/(?:₹|Rs\\.?)\\s*([\\d,]+(?:\\.\\d{1,2})?)/i) || [])[1] || '0').replace(/,/g, ''));
    const oid = (a.href.match(/order_id=([^&]+)/) || txt.match(/\\b(OD\\d{12,22})\\b/) || [])[1] || '';
    const date = (txt.match(/([A-Za-z]+\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4})/) || [])[1] || '';
    items.push({ item: title, price, date, orderId: oid, platform: 'Flipkart' });
  });
  const payload = items.length ? JSON.stringify(items, null, 2) : document.body.innerText;
  copy(payload);
  console.log('✅ WiseShopper copied ' + (items.length || 'page text') + ' Flipkart orders! Paste back in WiseShopper.');
})();`,
  },
  dmart: {
    label: "DMart Ready",
    icon: "🏬",
    displayName: "DMart Ready",
    ordersUrl: "https://www.dmart.in/orders",
    sourceTag: "dmart_sync",
    accent: "#22c55e",
    csvHint: "Upload a CSV or JSON file exported from DMart or WiseShopper.",
    script: buildGenericScript("DMart", '[class*="order"], [data-testid*="order"], tr, li'),
  },
  medplus: {
    label: "MedPlus",
    icon: "🩺",
    displayName: "MedPlus",
    ordersUrl: "https://www.medplusmart.com/ordersHistory",
    sourceTag: "medplus_sync",
    accent: "#009EE3",
    csvHint: "Upload a CSV or JSON file of your MedPlus medicine orders.",
    script: buildGenericScript("MedPlus", '[class*="order"], [class*="Order"], tr, li'),
  },
  davaindia: {
    label: "DavaIndia",
    icon: "💊",
    displayName: "DavaIndia",
    ordersUrl: "https://www.davaindia.com/me/orders",
    sourceTag: "davaindia_sync",
    accent: "#10b981",
    csvHint: "Upload a CSV or JSON file of your DavaIndia generic medicine orders.",
    script: buildGenericScript("DavaIndia", '[class*="order"], [class*="Order"], tr, li'),
  },
};

export const OrderSyncModal: React.FC<OrderSyncModalProps> = ({
  isOpen,
  onClose,
  pincode,
  onOrdersSynced,
  showToast,
  initialPlatform = "amazon",
}) => {
  const [platform, setPlatform] = useState<OrderPlatform>(initialPlatform);
  const [activeTab, setActiveTab] = useState<"auto" | "paste" | "file" | "image">("auto");
  const [maxPages, setMaxPages] = useState<number>(5);
  const [amazonTimeFilter, setAmazonTimeFilter] = useState<string>("all-recent");
  const [incrementalOnly, setIncrementalOnly] = useState<boolean>(true);
  const [checkpoint, setCheckpoint] = useState<SyncCheckpoint | null>(null);
  const [rawInput, setRawInput] = useState("");
  const [isExtracting, setIsExtracting] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedOrderItem[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<Record<number, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setPlatform(initialPlatform);
      setCheckpoint(getSyncCheckpoint(initialPlatform));
      setErrorMsg(null);
      setExtracted([]);
      setSelectedIdx({});
    }
  }, [isOpen, initialPlatform]);

  if (!isOpen) return null;

  const meta = PLATFORM_META[platform];

  const selectAllItems = (items: ExtractedOrderItem[]) => {
    const map: Record<number, boolean> = {};
    items.forEach((_, i) => {
      map[i] = true;
    });
    setSelectedIdx(map);
  };

  const handlePlatformSwitch = (next: OrderPlatform) => {
    setPlatform(next);
    setCheckpoint(getSyncCheckpoint(next));
    setErrorMsg(null);
    setExtracted([]);
    setSelectedIdx({});
  };

  const handleAutoBrowserSync = async () => {
    setIsExtracting(true);
    setErrorMsg(null);
    setExtracted([]);
    try {
      const res = await fetch("/api/local-order-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          maxPages,
          timeFilter: platform === "amazon" ? amazonTimeFilter : undefined,
          sinceDate: incrementalOnly ? checkpoint?.latestOrderDate : undefined,
          knownOrderIds: incrementalOnly ? checkpoint?.knownOrderIds : undefined,
        }),
      });
      const data = await res.json();

      if (data.supported === false) {
        setErrorMsg(data.error || "Local browser sync unavailable. Use Copy-Paste or CSV tab.");
        return;
      }

      if (data.items && data.items.length > 0) {
        setExtracted(data.items);
        selectAllItems(data.items);
        showToast(`✅ Synced ${data.items.length} newer ${meta.displayName} order item(s)!`);
        return;
      }

      if (incrementalOnly && checkpoint && !data.error) {
        showToast(`✅ You're up to date! No newer ${meta.displayName} orders since ${checkpoint.latestOrderDate || checkpoint.lastSyncedAt}.`);
        return;
      }

      if (data.fallbackText) {
        const parseRes = await fetch("/api/platform-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform, mode: "text", content: data.fallbackText }),
        });
        const parseData = await parseRes.json();
        if (parseData.items?.length > 0) {
          setExtracted(parseData.items);
          selectAllItems(parseData.items);
          showToast(`✅ Extracted ${parseData.items.length} ${meta.displayName} order item(s)!`);
          return;
        }
      }

      setErrorMsg(data.error || `No ${meta.displayName} orders detected. Try the Copy-Paste tab!`);
    } catch {
      setErrorMsg("Failed to launch local browser sync. Try Copy-Paste or CSV upload.");
    } finally {
      setIsExtracting(false);
    }
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(meta.script);
      showToast(`📋 Extractor script copied for ${meta.displayName}!`);
    } catch {
      showToast("⚠️ Could not copy automatically. Please copy from the box.");
    }
  };

  const handleExtractText = async () => {
    if (!rawInput.trim()) return;
    setIsExtracting(true);
    setErrorMsg(null);
    setExtracted([]);

    try {
      const trimmed = rawInput.trim();
      const mode = trimmed.startsWith("[") || trimmed.startsWith("{") ? "json" : "text";
      const res = await fetch("/api/platform-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform, mode, content: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to extract orders");

      const items: ExtractedOrderItem[] = data.items || [];
      if (items.length === 0) {
        setErrorMsg(
          `No ${meta.displayName} items detected. Make sure you copied the full Orders page (Ctrl+A → Ctrl+C) or try CSV/Screenshot.`
        );
      } else {
        setExtracted(items);
        selectAllItems(items);
        showToast(`✅ Extracted ${items.length} ${meta.displayName} order item(s)!`);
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
        const res = await fetch("/api/platform-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform,
            mode: "image",
            content: base64,
            mimeType: file.type || "image/jpeg",
          }),
        });
        const data = await res.json();
        const items: ExtractedOrderItem[] = data.items || [];
        if (items.length === 0) {
          setErrorMsg("Could not read items from this image. Try a clearer screenshot.");
        } else {
          setExtracted(items);
          selectAllItems(items);
          showToast(`📸 Extracted ${items.length} items from ${meta.displayName} screenshot!`);
        }
      } catch {
        setErrorMsg("Failed to scan receipt image.");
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
    reader.onload = () => {
      const text = String(reader.result || "");
      if (file.name.endsWith(".json")) {
        setRawInput(text);
        setActiveTab("paste");
        return;
      }
      const parsed = Papa.parse<Record<string, string>>(text, {
        header: true,
        skipEmptyLines: true,
      });
      const items: ExtractedOrderItem[] = (parsed.data || [])
        .map((row) => {
          const itemName =
            row["Product Name"] ||
            row.item ||
            row.name ||
            row.Item ||
            row.Product ||
            row.title ||
            "";
          const rawPrice =
            row["Total Owed"] ||
            row["Unit Price"] ||
            row.price ||
            row.Price ||
            row.total ||
            row.Total ||
            "0";
          const price = Math.round(Number(String(rawPrice).replace(/[^0-9.]/g, "")) || 0);
          const mrp = Math.round(
            Number(String(row.mrp || row.MRP || 0).replace(/[^0-9.]/g, "")) ||
              (price > 0 ? price * 1.1 : 0)
          );
          const dateRaw =
            row["Order Date"] || row.date || row.Date || new Date().toISOString().slice(0, 10);
          const date = String(dateRaw).slice(0, 10);
          const orderId = row["Order ID"] || row.orderId || row.OrderId || undefined;
          return {
            item: itemName.trim(),
            specification: row.specification || row.ASIN || `${meta.displayName} CSV Import`,
            price,
            mrp: mrp >= price ? mrp : price,
            savings: Math.max(0, mrp - price),
            date,
            orderId: orderId ? String(orderId).trim() : undefined,
            category: row.category || "grocery",
            quantity: Number(row.Quantity || row.quantity || 1),
            platform: meta.displayName,
          };
        })
        .filter((x) => x.item.length >= 2);

      if (items.length === 0) {
        setErrorMsg("No valid order rows found in this CSV.");
      } else {
        setExtracted(items);
        selectAllItems(items);
        showToast(`📄 Loaded ${items.length} items from ${file.name}`);
      }
    };
    reader.readAsText(file);
  };

  const handleImportSelected = () => {
    const chosen = extracted.filter((_, i) => selectedIdx[i]);
    if (chosen.length === 0) {
      showToast("Select at least one item to import.");
      return;
    }

    const toImport = chosen.map((c) => {
      const detailLink =
        c.orderId && platform === "amazon"
          ? `https://www.amazon.in/gp/your-account/order-details?orderID=${c.orderId}`
          : c.orderId && platform === "davaindia"
          ? `https://www.davaindia.com/my-account/view-order/${c.orderId}/`
          : meta.ordersUrl;
      return {
        date: c.date.includes(" ") ? c.date : `${c.date} 12:00`,
        item: c.item,
        specification: c.specification || `${meta.displayName} Order`,
        platform: c.platform || meta.displayName,
        price: c.price,
        delivery: 0,
        total: c.price,
        mrp: c.mrp,
        savings: c.savings,
        rating: 4.5,
        link: detailLink,
        category: c.category,
        points_earned: Math.round(c.price * 0.01),
        pincode,
        payment_method: `${meta.displayName} Sync`,
        orderId: c.orderId,
        quantity: c.quantity || 1,
        source: meta.sourceTag,
      };
    });

    const res = importPurchases(toImport);
    const updatedCp = updateSyncCheckpoint(platform, chosen);
    setCheckpoint(updatedCp);
    onOrdersSynced(res.records);
    showToast(
      `✅ Imported ${res.added} ${meta.displayName} item(s)${
        res.skipped > 0 ? ` (${res.skipped} duplicate(s) skipped)` : ""
      }!`
    );
    onClose();
  };

  const selectedCount = extracted.filter((_, i) => selectedIdx[i]).length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 680, maxHeight: "90vh", overflowY: "auto" }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <div className="modal-title" style={{ margin: 0 }}>
            🔗 Sync Historical Orders
          </div>
          <button className="item-remove" style={{ fontSize: 20 }} onClick={onClose}>
            ✕
          </button>
        </div>

        <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 14 }}>
          Connect your <strong>Amazon</strong>, <strong>Flipkart</strong>,{" "}
          <strong>DMart Ready</strong>, <strong>MedPlus</strong>, or <strong>DavaIndia</strong> past
          orders so WiseShopper can recommend reorders and compare live prices against what you paid
          before.
        </p>

        {/* Platform Selector */}
        <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
          {(["amazon", "flipkart", "dmart", "medplus", "davaindia"] as OrderPlatform[]).map((p) => {
            const pm = PLATFORM_META[p];
            const active = platform === p;
            return (
              <button
                key={p}
                className={active ? "btn-primary" : "btn-secondary"}
                style={{
                  padding: "7px 14px",
                  fontSize: 13,
                  borderColor: active ? pm.accent : undefined,
                  background: active ? pm.accent : undefined,
                  color: active ? "#0f172a" : undefined,
                  fontWeight: 700,
                }}
                onClick={() => handlePlatformSwitch(p)}
              >
                {pm.icon} {pm.label}
              </button>
            );
          })}
        </div>

        {/* Method Tabs */}
        <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
          <button
            className={`nav-btn ${activeTab === "auto" ? "active" : ""}`}
            style={{ fontSize: 12, padding: "6px 12px" }}
            onClick={() => setActiveTab("auto")}
          >
            🌐 Auto-Sync Browser
          </button>
          <button
            className={`nav-btn ${activeTab === "paste" ? "active" : ""}`}
            style={{ fontSize: 12, padding: "6px 12px" }}
            onClick={() => setActiveTab("paste")}
          >
            📋 Copy-Paste / Script
          </button>
          <button
            className={`nav-btn ${activeTab === "file" ? "active" : ""}`}
            style={{ fontSize: 12, padding: "6px 12px" }}
            onClick={() => setActiveTab("file")}
          >
            📄 CSV / JSON
          </button>
          <button
            className={`nav-btn ${activeTab === "image" ? "active" : ""}`}
            style={{ fontSize: 12, padding: "6px 12px" }}
            onClick={() => setActiveTab("image")}
          >
            📸 Screenshot
          </button>
        </div>

        {/* TAB 1: Auto-Sync Browser */}
        {activeTab === "auto" && (
          <div
            style={{
              background: "rgba(34, 197, 94, 0.06)",
              border: "1px solid rgba(34, 197, 94, 0.25)",
              borderRadius: 12,
              padding: 16,
              marginBottom: 14,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>
              {meta.icon} 1-Click Assisted {meta.displayName} Login & Sync
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.6, marginBottom: 12 }}>
              1. Click the button below to open <strong>{meta.ordersUrl}</strong> in a real Chrome/Edge window.<br />
              2. Sign in once (OTP/2FA stays strictly inside your browser) and open <strong>My Orders</strong> if not already there.<br />
              3. WiseShopper detects your Orders page, auto-scrolls &amp; paginates up to <strong>{maxPages} page(s)</strong>, and imports your items!
            </div>
            {checkpoint && (
              <div
                style={{
                  fontSize: 11,
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: "rgba(34, 197, 94, 0.12)",
                  border: "1px solid rgba(34, 197, 94, 0.3)",
                  color: "#4ade80",
                  marginBottom: 10,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                }}
              >
                <span>
                  ✅ Last synced: <strong>{checkpoint.lastSyncedAt}</strong> ({checkpoint.totalSynced} items saved
                  {checkpoint.latestOrderDate ? ` • Latest: ${checkpoint.latestOrderDate}` : ""})
                </span>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={incrementalOnly}
                    onChange={(e) => setIncrementalOnly(e.target.checked)}
                  />
                  Newer orders only
                </label>
              </div>
            )}
            <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
              {[
                { pages: 1, label: "Recent (1 page)" },
                { pages: 5, label: "Deep Sync (5 pages)" },
                { pages: 10, label: "Full History (10 pages)" },
              ].map((opt) => (
                <button
                  key={opt.pages}
                  type="button"
                  className={maxPages === opt.pages ? "btn-primary" : "btn-secondary"}
                  style={{ fontSize: 11, padding: "4px 10px" }}
                  onClick={() => setMaxPages(opt.pages)}
                  disabled={isExtracting}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {platform === "amazon" && (
              <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Time Range:</span>
                {[
                  { id: "all-recent", label: "All Years (2026–2024)" },
                  { id: "months-3", label: "Past 3 Months" },
                  { id: "year-2026", label: "2026" },
                  { id: "year-2025", label: "2025" },
                  { id: "year-2024", label: "2024" },
                ].map((tf) => (
                  <button
                    key={tf.id}
                    type="button"
                    className={amazonTimeFilter === tf.id ? "btn-primary" : "btn-secondary"}
                    style={{ fontSize: 11, padding: "4px 9px" }}
                    onClick={() => setAmazonTimeFilter(tf.id)}
                    disabled={isExtracting}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>
            )}
            <button
              className="btn-primary"
              onClick={handleAutoBrowserSync}
              disabled={isExtracting}
              style={{ width: "100%", padding: "10px 16px" }}
            >
              {isExtracting
                ? `⏳ Waiting for ${meta.displayName} orders in browser…`
                : `🚀 Open ${meta.displayName} & Auto-Extract Orders`}
            </button>
          </div>
        )}

        {/* TAB 2: Copy-Paste / Script */}
        {activeTab === "paste" && (
          <div>
            <div
              style={{
                background: "rgba(59, 130, 246, 0.08)",
                border: "1px solid rgba(59, 130, 246, 0.25)",
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
                fontSize: 12,
                lineHeight: 1.6,
              }}
            >
              <strong>Fastest manual way:</strong> Open{" "}
              <a
                href={meta.ordersUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#60a5fa", textDecoration: "underline" }}
              >
                {meta.displayName} Orders ↗
              </a>
              , press <code>Ctrl+A</code> then <code>Ctrl+C</code>, and paste below.
              <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ color: "var(--text-muted)" }}>Or run DevTools script:</span>
                <button
                  className="btn-secondary"
                  style={{ fontSize: 11, padding: "4px 10px" }}
                  onClick={handleCopyScript}
                >
                  📋 Copy {meta.displayName} Console Script
                </button>
              </div>
            </div>

            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder={`Paste your ${meta.displayName} Orders page text (Ctrl+A → Ctrl+C) or JSON here...`}
              rows={5}
              style={{
                width: "100%",
                padding: 12,
                borderRadius: 10,
                border: "1px solid var(--border-color)",
                background: "var(--bg-secondary)",
                color: "var(--text-primary)",
                fontSize: 12,
                marginBottom: 10,
              }}
            />

            <button
              className="btn-primary"
              onClick={handleExtractText}
              disabled={!rawInput.trim() || isExtracting}
              style={{ width: "100%", marginBottom: 14 }}
            >
              {isExtracting ? "⏳ Extracting Orders..." : `🔍 Extract ${meta.displayName} Items`}
            </button>
          </div>
        )}

        {/* TAB 3: CSV / JSON */}
        {activeTab === "file" && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 10 }}>
              {meta.csvHint}
            </div>
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,.json"
              onChange={handleCsvUpload}
              style={{ display: "none" }}
            />
            <button
              className="btn-secondary"
              style={{ width: "100%", padding: 18, borderStyle: "dashed" }}
              onClick={() => csvInputRef.current?.click()}
            >
              📄 Choose {meta.displayName} CSV or JSON File
            </button>
          </div>
        )}

        {/* TAB 4: Screenshot */}
        {activeTab === "image" && (
          <div style={{ marginBottom: 14 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              style={{ display: "none" }}
            />
            <button
              className="btn-secondary"
              style={{ width: "100%", padding: 18, borderStyle: "dashed" }}
              onClick={() => fileInputRef.current?.click()}
              disabled={isExtracting}
            >
              {isExtracting
                ? `⏳ Scanning ${meta.displayName} screenshot...`
                : `📸 Upload ${meta.displayName} Order Screenshot`}
            </button>
            {previewImg && (
              <img
                src={previewImg}
                alt="Order preview"
                style={{ maxHeight: 150, marginTop: 10, borderRadius: 8, objectFit: "contain" }}
              />
            )}
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(239, 68, 68, 0.12)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              color: "#f87171",
              fontSize: 12,
              marginBottom: 12,
            }}
          >
            ⚠️ {errorMsg}
          </div>
        )}

        {/* Extracted Items Preview */}
        {extracted.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                Detected {meta.displayName} Items ({selectedCount}/{extracted.length} selected)
              </strong>
              <button
                className="btn-secondary"
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => selectAllItems(extracted)}
              >
                Select All
              </button>
            </div>

            <div
              style={{
                maxHeight: 220,
                overflowY: "auto",
                border: "1px solid var(--border-color)",
                borderRadius: 10,
                padding: 8,
                marginBottom: 12,
              }}
            >
              {extracted.map((it, idx) => (
                <label
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "6px 8px",
                    borderBottom: "1px solid var(--border-color)",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={!!selectedIdx[idx]}
                      onChange={(e) =>
                        setSelectedIdx((prev) => ({ ...prev, [idx]: e.target.checked }))
                      }
                    />
                    <div>
                      <div style={{ fontWeight: 600 }}>{it.item}</div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {it.platform} • {it.date} {it.orderId ? `• #${it.orderId}` : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ fontWeight: 700, color: "#22c55e", whiteSpace: "nowrap" }}>
                    {it.price > 0 ? `₹${it.price}` : "—"}
                  </div>
                </label>
              ))}
            </div>

            <button className="btn-primary" style={{ width: "100%" }} onClick={handleImportSelected}>
              ✅ Import {selectedCount} {meta.displayName} Item(s) to WiseShopper
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
