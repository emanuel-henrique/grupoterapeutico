import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  createMercadoPagoClient,
  isMercadoPagoConfigured,
} from "@/lib/mercadopago/client";
import {
  CheckoutValidationError,
  executeCheckout,
} from "@/lib/checkout/service";
import {
  BatchNotFoundError,
  SoldOutError,
} from "@/lib/reservations";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Banco de dados não configurado neste ambiente." },
      { status: 503 },
    );
  }

  if (!isMercadoPagoConfigured()) {
    return NextResponse.json(
      {
        error:
          "Credenciais de teste do Mercado Pago ainda não configuradas (MERCADOPAGO_ACCESS_TOKEN).",
      },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Corpo da requisição JSON inválido." },
      { status: 400 },
    );
  }

  try {
    const db = getDb();
    const mpClient = createMercadoPagoClient();
    const result = await executeCheckout({
      db,
      mpClient,
      rawBody: body,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof CheckoutValidationError) {
      return NextResponse.json(
        { error: err.message, fieldErrors: err.fieldErrors },
        { status: err.status },
      );
    }
    if (err instanceof BatchNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof SoldOutError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("[api/checkout] erro inesperado:", err);
    return NextResponse.json(
      { error: "Não foi possível processar o pagamento agora. Tente novamente." },
      { status: 500 },
    );
  }
}
