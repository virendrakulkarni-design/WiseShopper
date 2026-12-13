// app/api/voice-list/route.ts
// Parses natural spoken shopping transcripts (English, Hindi, Marathi, Hinglish) into clean item names

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { normalizeToEnglish } from "@/lib/language-detector";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

function deterministicSplit(transcript: string): string[] {
  const cleaned = transcript
    .replace(/\b(i need|i want|please add|add to list|reorder|buy|get me|mujhe chahiye|chahiye|lena hai|mangwana hai)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = cleaned
    .split(/,|\n|;|\b(?:and|also|then|plus|aur|ani|tatha|va)\b/i)
    .map((s) =>
      normalizeToEnglish(
        s
          .replace(/^[-•*\d.)\s]+/, "")
          .replace(/\b(?:packets?|strips?|bottles?|packs?)\s+of\b/gi, "")
          .trim()
      )
    )
    .filter((s) => s.length >= 2);

  return Array.from(new Set(parts)).slice(0, 40);
}

export async function POST(req: NextRequest) {
  try {
    const { transcript = "" } = await req.json();
    const text = String(transcript).trim();
    if (!text) {
      return NextResponse.json({ items: [], source: "empty" });
    }

    if (GEMINI_API_KEY && GEMINI_API_KEY !== "your_gemini_api_key_here") {
      try {
        const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

        const prompt = `Convert this spoken shopping/reorder transcript (may be English, Hindi, Marathi, or Hinglish) into a clean JSON array of product strings suitable for Indian e-commerce search.
Examples:
- "i need two packets of tata salt 1 kg and dolo 650" -> ["Tata Salt 1kg", "Dolo 650"]
- "ek kilo aashirvaad atta aur 500 gram amul butter" -> ["Aashirvaad Atta 1kg", "Amul Butter 500g"]

Return ONLY a valid JSON array of strings.
TRANSCRIPT:
${text.slice(0, 4000)}`;

        const result = await model.generateContent(prompt);
        const raw = result.response.text().trim();
        const match = raw.match(/\[[\s\S]*\]/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const items = parsed
              .map((x) => String(x).trim())
              .filter((x) => x.length >= 2);
            if (items.length > 0) {
              return NextResponse.json({ items, source: "gemini" });
            }
          }
        }
      } catch (err) {
        console.warn("[api/voice-list] Gemini parse failed, using deterministic splitter:", err);
      }
    }

    return NextResponse.json({
      items: deterministicSplit(text),
      source: "parser",
    });
  } catch (error) {
    console.error("[api/voice-list] error:", error);
    return NextResponse.json({ items: [], error: "Failed to parse voice transcript" }, { status: 500 });
  }
}
