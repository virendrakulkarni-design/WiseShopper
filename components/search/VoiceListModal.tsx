"use client";

import React, { useState, useRef, useEffect } from "react";

interface VoiceListModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddItems: (items: string[]) => void;
  onAddAndSearch?: (items: string[]) => void;
  showToast: (msg: string) => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const LANG_OPTIONS = [
  { code: "en-IN", label: "🇮🇳 English (IN)" },
  { code: "hi-IN", label: "हिंदी (Hindi)" },
  { code: "mr-IN", label: "मराठी (Marathi)" },
];

export const VoiceListModal: React.FC<VoiceListModalProps> = ({
  isOpen,
  onClose,
  onAddItems,
  onAddAndSearch,
  showToast,
}) => {
  const [lang, setLang] = useState("en-IN");
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimText, setInterimText] = useState("");
  const [parsedItems, setParsedItems] = useState<Array<{ name: string; selected: boolean }>>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const w = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionInstance;
        webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
      };
      if (!w.SpeechRecognition && !w.webkitSpeechRecognition) {
        setSpeechSupported(false);
      }
    }
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!isOpen && isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
    }
  }, [isOpen, isListening]);

  if (!isOpen) return null;

  const startListening = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setSpeechSupported(false);
      showToast("⚠️ Speech recognition not supported in this browser. Type or use OS dictation below.");
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;

      rec.onresult = (event) => {
        let finalChunk = "";
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            finalChunk += res[0].transcript + " ";
          } else {
            interim += res[0].transcript;
          }
        }
        if (finalChunk) {
          setTranscript((prev) => (prev ? prev.trimEnd() + ", " + finalChunk.trim() : finalChunk.trim()));
        }
        setInterimText(interim);
      };

      rec.onerror = (event) => {
        if (event.error === "not-allowed") {
          showToast("🎤 Microphone permission denied. Please allow mic access in your browser.");
        } else if (event.error === "no-speech") {
          showToast("🎤 No speech detected. Try speaking closer to the mic.");
        } else if (event.error !== "aborted") {
          showToast(`🎤 Microphone notice: ${event.error}`);
        }
        setIsListening(false);
      };

      rec.onend = () => {
        setIsListening(false);
        setInterimText("");
      };

      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch {
      showToast("⚠️ Could not start microphone. Check browser permissions.");
    }
  };

  const stopListening = () => {
    recognitionRef.current?.stop();
    setIsListening(false);
    setInterimText("");
  };

  const handleParseTranscript = async () => {
    const fullText = [transcript, interimText].filter(Boolean).join(" ").trim();
    if (!fullText) return;
    if (isListening) stopListening();

    setIsParsing(true);
    try {
      const res = await fetch("/api/voice-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: fullText }),
      });
      const data = await res.json();
      const items: string[] = data.items || [];
      if (items.length === 0) {
        showToast("No items detected. Try speaking items separated by 'and' or commas.");
      } else {
        setParsedItems(items.map((name) => ({ name, selected: true })));
        showToast(`✨ Built list with ${items.length} spoken item(s)!`);
      }
    } catch {
      showToast("❌ Failed to parse spoken list.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleConfirm = (andSearch = false) => {
    const chosen = parsedItems.filter((i) => i.selected).map((i) => i.name);
    if (chosen.length === 0) return;
    if (andSearch && onAddAndSearch) {
      onAddAndSearch(chosen);
    } else {
      onAddItems(chosen);
    }
    setTranscript("");
    setInterimText("");
    setParsedItems([]);
    onClose();
    showToast(`✅ Added ${chosen.length} spoken item(s) to your list!`);
  };

  const selectedCount = parsedItems.filter((i) => i.selected).length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div className="modal-title" style={{ margin: 0 }}>🎤 Speak to Build Your List</div>
          <button className="item-remove" style={{ fontSize: 20 }} onClick={onClose}>✕</button>
        </div>

        <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 12 }}>
          Tap the mic and say your items naturally (e.g.{" "}
          <em>&ldquo;Dolo 650 strip, Tata Salt 1kg, and Amul Butter 500g&rdquo;</em>).
        </p>

        {/* Language Selector */}
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {LANG_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              className={lang === opt.code ? "btn-primary" : "btn-secondary"}
              style={{ fontSize: 12, padding: "5px 12px" }}
              onClick={() => setLang(opt.code)}
              disabled={isListening}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Mic Control */}
        <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
          {!isListening ? (
            <button
              className="btn-primary"
              style={{
                flex: 1,
                padding: "12px 16px",
                background: "linear-gradient(135deg, #22c55e, #16a34a)",
              }}
              onClick={startListening}
              disabled={!speechSupported}
            >
              🎤 Start Speaking
            </button>
          ) : (
            <button
              className="btn-primary"
              style={{
                flex: 1,
                padding: "12px 16px",
                background: "linear-gradient(135deg, #ef4444, #dc2626)",
              }}
              onClick={stopListening}
            >
              ⏹️ Stop Listening…
            </button>
          )}
          {transcript && (
            <button
              className="btn-secondary"
              style={{ padding: "10px 14px" }}
              onClick={() => {
                setTranscript("");
                setParsedItems([]);
              }}
            >
              Clear
            </button>
          )}
        </div>

        {!speechSupported && (
          <div style={{ fontSize: 12, color: "#fbbf24", marginBottom: 8 }}>
            ⚠️ Browser speech recognition is unavailable here. You can still type or use Windows/macOS dictation (Win+H) in the box below.
          </div>
        )}

        {/* Live Transcript Box */}
        <textarea
          value={interimText ? `${transcript} ${interimText}`.trim() : transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="Your spoken items will appear here in real time..."
          rows={4}
          style={{
            width: "100%",
            padding: 12,
            borderRadius: 10,
            border: isListening ? "1px solid #ef4444" : "1px solid var(--border-color)",
            background: "var(--bg-secondary)",
            color: "var(--text-primary)",
            fontSize: 13,
            marginBottom: 10,
          }}
        />

        <button
          className="btn-primary"
          style={{ width: "100%", marginBottom: 14 }}
          onClick={handleParseTranscript}
          disabled={(!transcript.trim() && !interimText.trim()) || isParsing}
        >
          {isParsing ? "⏳ Building List..." : "✨ Build List from Speech"}
        </button>

        {/* Parsed Items */}
        {parsedItems.length > 0 && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: "var(--text-secondary)" }}>
              Spoken Items ({selectedCount}/{parsedItems.length} selected)
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 180, overflowY: "auto", marginBottom: 12 }}>
              {parsedItems.map((it, idx) => (
                <label
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 10px",
                    borderRadius: 8,
                    background: it.selected ? "rgba(34, 197, 94, 0.1)" : "var(--bg-primary)",
                    border: "1px solid var(--border-color)",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={it.selected}
                    onChange={() =>
                      setParsedItems((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, selected: !item.selected } : item))
                      )
                    }
                  />
                  <span style={{ flex: 1 }}>{it.name}</span>
                </label>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="btn-secondary"
                style={{ flex: 1, justifyContent: "center" }}
                onClick={() => handleConfirm(false)}
              >
                ➕ Add {selectedCount} to List
              </button>
              {onAddAndSearch && (
                <button
                  className="btn-primary"
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => handleConfirm(true)}
                >
                  🔍 Add & Compare Prices
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
