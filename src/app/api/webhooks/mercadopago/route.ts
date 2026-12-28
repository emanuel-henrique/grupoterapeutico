import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  createMercadoPagoClient,
  isMercadoPagoConfigured,
} from "@/lib/mercadopago/client";
import { processMercadoPagoWebhook } from "@/lib/webhooks/processor";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isDatabaseConfigured() || !isMercadoPagoConfigured()) {
    return NextResponse.json(
      { error: "Ambiente de webhook ainda não configurado." },
      { status: 503 },
    );
  }

  const url = new URL(request.url);
  const queryDataId = url.searchParams.get("data.id") ?? url.searchParams.get("id");
  const queryTopic = url.searchParams.get("type") ?? url.searchParams.get("topic");
  const xSignature = request.headers.get("x-signature");
  const xRequestId = request.headers.get("x-request-id");

  let body: Record<string, unknown> | null = null;
  try {
    const raw = await request.text();
    if (raw) {
      body = JSON.parse(raw) as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json({ error: "JSON inválido." }, { status: 400 });
  }

  try {
    const db = getDb();
    const mpClient = createMercadoPagoClient();
    const result = await processMercadoPagoWebhook({
      db,
      mpClient,
      input: {
        xSignature,
        xRequestId,
        queryDataId,
        queryTopic,
        body,
        webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET,
      },
    });

    return NextResponse.json(
      {
        outcome: result.outcome,
        orderStatus: result.orderStatus,
        message: result.message,
      },
      { status: result.httpStatus },
    );
  } catch (err) {
    console.error("[api/webhooks/mercadopago] erro:", err);
    return NextResponse.json(
      { error: "Erro ao processar notificação." },
      { status: 500 },
    );
  }
}
