import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  createMercadoPagoClient,
  isMercadoPagoConfigured,
} from "@/lib/mercadopago/client";
import { expireOverdueReservations } from "@/lib/jobs/expire-reservations";

export const dynamic = "force-dynamic";

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const authHeader = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handleCron(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  if (!isDatabaseConfigured() || !isMercadoPagoConfigured()) {
    return NextResponse.json(
      { error: "Banco ou Mercado Pago não configurados." },
      { status: 503 },
    );
  }

  try {
    const db = getDb();
    const mpClient = createMercadoPagoClient();
    const summary = await expireOverdueReservations({ db, mpClient });
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    console.error("[api/cron/expire] erro:", err);
    return NextResponse.json(
      { error: "Erro na rotina de expiração." },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handleCron(request);
}

export async function POST(request: Request) {
  return handleCron(request);
}
