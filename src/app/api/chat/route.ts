import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// Modelos de texto de tu lista (sin prefijo "models/", sin imagen/embedding/preview)
const CANDIDATE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
];

const SATURATION_MESSAGE =
  "No fue posible obtener respuesta de los modelos disponibles en este momento. Intenta de nuevo en unos segundos.";

const REQUEST_TIMEOUT_MS = 10000;
const RETRIES_PER_MODEL = 2;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function getErrorStatus(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null) {
    const record = err as {
      status?: unknown;
      statusCode?: unknown;
      cause?: { status?: unknown };
    };
    const raw = record.status ?? record.statusCode ?? record.cause?.status;
    const parsed = Number(raw);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

async function generateWithTimeout(
  model: string,
  contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await ai.models.generateContent({
      model,
      contents,
      config: {
        abortSignal: controller.signal,
      },
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function generateReply(
  contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>
): Promise<{ reply?: string; saturated: boolean }> {
  for (const model of CANDIDATE_MODELS) {
    for (let attempt = 0; attempt < RETRIES_PER_MODEL; attempt++) {
      try {
        const response = await generateWithTimeout(model, contents);
        const text = response.text?.trim();
        if (text) {
          console.info(`[chatbot] Respuesta generada con modelo=${model}`);
          return { reply: text, saturated: false };
        }
      } catch (err) {
        const status = getErrorStatus(err);
        const isAbort = err instanceof Error && err.name === "AbortError";

        console.warn(
          `[chatbot] Fallo en modelo=${model} intento=${attempt + 1}/${RETRIES_PER_MODEL} status=${status ?? "unknown"} abort=${isAbort}`
        );

        // Solo reintenta el mismo modelo en congestión/cuota/timeout;
        // ante 403, 404 u otro error pasa directo al siguiente modelo.
        if ((status === 503 || status === 429 || isAbort) && attempt < RETRIES_PER_MODEL - 1) {
          await sleep(600 * (attempt + 1));
          continue;
        }

        break;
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
      return NextResponse.json(
        { error: SATURATION_MESSAGE, reply: SATURATION_MESSAGE },
        { status: 503 }
      );
    }

    return NextResponse.json({ reply: result.reply });
  } catch (err) {
    console.error("Error inesperado en /api/chat:", err);
    return NextResponse.json(
      { error: "Error al consultar la API de Gemini. Revisa tu cuota o conexión." },
      { status: 500 }
    );
  }
}