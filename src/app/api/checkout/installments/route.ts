import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { groupConfig } from "@/config/group";
import { getDb, isDatabaseConfigured } from "@/db";
import { batches } from "@/db/schema";
import {
  createMercadoPagoClient,
  isMercadoPagoConfigured,
} from "@/lib/mercadopago/client";
import { apiAmountToCents } from "@/lib/money";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isDatabaseConfigured() || !isMercadoPagoConfigured()) {
    return NextResponse.json(
      {
        error: "Parcelamento indisponível até configurar banco e Mercado Pago.",
        options: [],
      },
      { status: 503 },
    );
  }

  const { searchParams } = new URL(request.url);
  const batchId = searchParams.get("batchId")?.trim();
  const bin = searchParams.get("bin")?.replace(/\D+/g, "").slice(0, 6);
  const paymentMethodId = searchParams.get("paymentMethodId")?.trim() || undefined;
  const customAmountParam = searchParams.get("amountCents");

  if (!batchId) {
    return NextResponse.json(
      { error: "batchId é obrigatório." },
      { status: 400 },
    );
  }

  try {
    const db = getDb();
    const [batch] = await db
      .select()
      .from(batches)
      .where(eq(batches.id, batchId))
      .limit(1);

    if (!batch) {
      return NextResponse.json(
        { error: "Lote não encontrado." },
        { status: 404 },
      );
    }

    let amountCents = batch.priceCents;
    if (customAmountParam) {
      const parsed = Number(customAmountParam);
      if (
        !Number.isInteger(parsed) ||
        parsed <= 0 ||
        parsed >= batch.priceCents
      ) {
        return NextResponse.json(
          { error: "Valor da parcela no cartão inválido para o lote." },
          { status: 400 },
        );
      }
      amountCents = parsed;
    }

    const mpClient = createMercadoPagoClient();
    const groups = await mpClient.getInstallments({
      amountCents,
      bin: bin && bin.length === 6 ? bin : undefined,
      paymentMethodId,
    });

    const group = groups[0];
    if (!group) {
      return NextResponse.json({
        paymentMethodId: paymentMethodId ?? null,
        issuerId: null,
        options: [],
      });
    }

    const options = group.payer_costs
      .filter((c) => c.installments <= groupConfig.payments.maxInstallments)
      .map((c) => {
        const apiTotalCents = apiAmountToCents(c.total_amount);
        const totalCents =
          groupConfig.payments.interestPayer === "seller"
            ? amountCents
            : apiTotalCents;
        return {
          installments: c.installments,
          installmentAmountCents:
            groupConfig.payments.interestPayer === "seller"
              ? Math.ceil(amountCents / c.installments)
              : apiAmountToCents(c.installment_amount),
          totalCents,
          hasInterest:
            groupConfig.payments.interestPayer === "buyer" &&
            totalCents > amountCents,
          recommendedMessage: c.recommended_message,
        };
      });

    return NextResponse.json({
      paymentMethodId: group.payment_method_id,
      issuerId: group.issuer?.id ?? null,
      issuerName: group.issuer?.name ?? null,
      options,
    });
  } catch (err) {
    console.error("[api/checkout/installments] erro:", err);
    return NextResponse.json(
      { error: "Erro ao consultar parcelas no Mercado Pago." },
      { status: 500 },
    );
  }
}
