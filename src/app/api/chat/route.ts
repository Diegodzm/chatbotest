import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const CANDIDATE_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
];

const SATURATION_MESSAGE =
  "Los servidores están saturados en este momento. Por favor, espera unos segundos e intenta enviar tu mensaje de nuevo.";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function getErrorStatus(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "status" in err) {
    return Number((err as { status?: unknown }).status);
  }
  return undefined;
}

async function generateReply(
  contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>
): Promise<{ reply?: string; saturated: boolean }> {
  for (const model of CANDIDATE_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
        });
        const text = response.text?.trim();
        if (text) {
          return { reply: text, saturated: false };
        }
      } catch (err) {
        const status = getErrorStatus(err);
        if (status === 503 || status === 429) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
  }

  return { saturated: true };
}

export async function POST(req: Request) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en .env.local." },
        { status: 500 }
      );
    }

    const body = await req.json();
    const messages: ChatMessage[] = Array.isArray(body?.messages)
      ? body.messages
      : [];

    if (messages.length === 0) {
      return NextResponse.json(
        { error: "No se recibieron mensajes para enviar." },
        { status: 400 }
      );
    }

    const contents: Array<{
      role: "user" | "model";
      parts: Array<{ text: string }>;
    }> = messages.map((msg) => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.content }],
    }));

    const result = await generateReply(contents);

    if (result.saturated || !result.reply) {
      return NextResponse.json({ reply: SATURATION_MESSAGE });
    }

    return NextResponse.json({ reply: result.reply });
  } catch (err) {
    console.error("Error en /api/chat:", err);
    return NextResponse.json(
      { error: "Error al consultar la API de Gemini. Revisa tu cuota o conexión." },
      { status: 500 }
    );
  }
}