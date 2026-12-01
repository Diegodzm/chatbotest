import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

export async function GET() {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta GEMINI_API_KEY" },
        { status: 500 }
      );
    }

    const pager = await ai.models.list();
    const models: Array<{ name?: string; displayName?: string }> = [];

    for await (const model of pager) {
      models.push({
        name: model.name,
        displayName: model.displayName,
      });
    }

    return NextResponse.json({ models });
  } catch (err) {
    console.error("Error listando modelos:", err);
    return NextResponse.json(
      { error: "No se pudieron listar los modelos" },
      { status: 500 }
    );
  }
}