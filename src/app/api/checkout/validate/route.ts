import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/db";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import {
  validateCheckoutPayload,
  validateSplitMatchesBatchPrice,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Etapa 3: Validação completa de servidor SEM cobrar no Mercado Pago.
 * Recusa e-mail divergente, CPF/CNPJ inválido, falta de aceite, soma errada
 * de Cartão + Pix e qualquer tentativa de envio de número de cartão/CVV.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Corpo da requisição JSON inválido." },
      { status: 400 },
    );
  }

  const validation = validateCheckoutPayload(body, {
    requireCardToken: false,
  });

  if (!validation.ok) {
    return NextResponse.json(validation, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        ok: true,
        dryRun: true,
        warning:
          "Banco de dados ainda não configurado; validação sintática concluída.",
        paymentMode: validation.data.paymentMode,
      },
      { status: 200 },
    );
  }

  try {
    const db = getDb();
    const batches = await listActiveBatchesWithAvailability(db);
    const batch = batches.find((b) => b.id === validation.data.batchId);

    if (!batch) {
      return NextResponse.json(
        { ok: false, error: "Lote não encontrado ou inativo." },
        { status: 404 },
      );
    }

    if (batch.availableSpots <= 0) {
      return NextResponse.json(
        { ok: false, error: "Não há mais vagas disponíveis neste lote." },
        { status: 409 },
      );
    }

    if (validation.data.paymentMode === "card_pix") {
      const splitCheck = validateSplitMatchesBatchPrice(
        batch.priceCents,
        validation.data.cardAmountCents,
        validation.data.pixAmountCents,
      );
      if (!splitCheck.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: splitCheck.error,
            fieldErrors: { cardAmountCents: splitCheck.error },
          },
          { status: 400 },
        );
      }
    }

    return NextResponse.json({
      ok: true,
      dryRun: true,
      batch: {
        id: batch.id,
        name: batch.name,
        priceCents: batch.priceCents,
        availableSpots: batch.availableSpots,
      },
      paymentMode: validation.data.paymentMode,
    });
  } catch (err) {
    console.error("[api/checkout/validate] erro:", err);
    return NextResponse.json(
      { ok: false, error: "Erro interno ao validar checkout." },
      { status: 500 },
    );
  }
}
