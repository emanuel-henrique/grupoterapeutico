import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import { orders, paymentLegs, reservations } from "@/db/schema";
import { verifyOrderStatusToken } from "@/lib/order-token";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Banco de dados não configurado." },
      { status: 503 },
    );
  }

  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get("orderId")?.trim() ?? "";
  const token = searchParams.get("token")?.trim() ?? "";

  if (!verifyOrderStatusToken(orderId, token)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const db = getDb();
  const [order] = await db
    .select({
      id: orders.id,
      externalReference: orders.externalReference,
      paymentMode: orders.paymentMode,
      status: orders.status,
      expectedTotalCents: orders.expectedTotalCents,
      chargedTotalCents: orders.chargedTotalCents,
      accessEmailSentAt: orders.accessEmailSentAt,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!order) {
    return NextResponse.json(
      { error: "Pedido não encontrado." },
      { status: 404 },
    );
  }

  const [reservation] = await db
    .select({
      status: reservations.status,
      expiresAt: reservations.expiresAt,
    })
    .from(reservations)
    .where(eq(reservations.orderId, orderId))
    .limit(1);

  const legs = await db
    .select({
      id: paymentLegs.id,
      method: paymentLegs.method,
      amountCents: paymentLegs.amountCents,
      chargedAmountCents: paymentLegs.chargedAmountCents,
      installments: paymentLegs.installments,
      status: paymentLegs.status,
      statusDetail: paymentLegs.statusDetail,
      pixQrCode: paymentLegs.pixQrCode,
      pixQrCodeBase64: paymentLegs.pixQrCodeBase64,
      boletoUrl: paymentLegs.boletoUrl,
      boletoBarcode: paymentLegs.boletoBarcode,
      expiresAt: paymentLegs.expiresAt,
    })
    .from(paymentLegs)
    .where(eq(paymentLegs.orderId, orderId));

  return NextResponse.json({
    orderId: order.id,
    externalReference: order.externalReference,
    paymentMode: order.paymentMode,
    status: order.status,
    expectedTotalCents: order.expectedTotalCents,
    chargedTotalCents: order.chargedTotalCents,
    accessEmailSent: Boolean(order.accessEmailSentAt),
    reservationStatus: reservation?.status ?? "active",
    reservationExpiresAt: reservation?.expiresAt
      ? reservation.expiresAt.toISOString()
      : null,
    legs: legs.map((l) => ({
      ...l,
      expiresAt: l.expiresAt ? l.expiresAt.toISOString() : null,
    })),
  });
}
