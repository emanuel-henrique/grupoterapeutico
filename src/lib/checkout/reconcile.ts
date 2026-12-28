import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db/types";
import { orders, paymentLegs, reservations } from "@/db/schema";
import {
  extractOrderAmountCents,
  extractPrimaryPayment,
  mapMpStatusToLegStatus,
  type MercadoPagoClient,
} from "@/lib/mercadopago/client";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import {
  sendOrderAccessEmailIfEligible,
  type EmailSender,
} from "@/lib/email/resend";

export interface ReconcileResult {
  orderStatus: string;
  reservationStatus: string;
  refundedLegs: string[];
  cancelledLegs: string[];
  accessEmailSent: boolean;
}

/**
 * Recalcula o estado agregado de um pedido a partir de suas pernas de pagamento.
 *
 * Regras:
 * - Pedido só vira `paid` (e reserva `confirmed`) quando TODAS as pernas estão `approved`.
 * - Em Cartão + Pix, se uma perna falha/expira/cancela:
 *   - Qualquer perna `approved` é estornada automaticamente no Mercado Pago.
 *   - Qualquer perna `pending`/`creating` é cancelada no Mercado Pago.
 *   - A reserva é liberada (`released` ou `expired`).
 * - E-mail de acesso só é disparado quando o pedido está `paid`.
 */
export async function reconcileOrderState(params: {
  db: AppDatabase;
  orderId: string;
  mpClient: MercadoPagoClient;
  emailSender?: EmailSender;
  now?: Date;
}): Promise<ReconcileResult> {
  const { db, orderId, mpClient, emailSender } = params;
  const now = params.now ?? new Date();

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!order) {
    throw new Error(`Pedido não encontrado para reconciliação: ${orderId}`);
  }

  let legs = await db
    .select()
    .from(paymentLegs)
    .where(eq(paymentLegs.orderId, orderId));

  const refundedLegs: string[] = [];
  const cancelledLegs: string[] = [];

  const allApproved =
    legs.length > 0 && legs.every((leg) => leg.status === "approved");
  const hasFailure = legs.some((leg) =>
    ["rejected", "expired", "cancelled", "refunded"].includes(leg.status),
  );
  const someApproved = legs.some((leg) => leg.status === "approved");

  let nextOrderStatus: typeof order.status = order.status;
  let nextReservationStatus: "active" | "confirmed" | "released" | "expired" =
    "active";

  // Aprovação tardia: a vaga deste pedido já tinha sido liberada (ex.: Pix pago
  // depois do prazo). Só confirma se ainda houver vaga; senão estorna tudo, para
  // nunca passar do limite do lote.
  if (allApproved && order.status !== "paid") {
    const [currentRes] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.orderId, orderId))
      .limit(1);
    const wasReleased =
      currentRes &&
      currentRes.status !== "active" &&
      currentRes.status !== "confirmed";

    if (wasReleased) {
      const availability = await listActiveBatchesWithAvailability(db, now);
      const batch = availability.find((b) => b.id === order.batchId);
      const hasRoom = Boolean(batch && batch.availableSpots > 0);

      if (!hasRoom) {
        for (const leg of legs) {
          if (leg.mpOrderId) {
            try {
              await mpClient.refundOrder(leg.mpOrderId, crypto.randomUUID());
              await db
                .update(paymentLegs)
                .set({ status: "refunded", refundedAt: now, updatedAt: now })
                .where(eq(paymentLegs.id, leg.id));
              refundedLegs.push(leg.id);
            } catch (err) {
              console.error(
                `[reconcile] falha ao estornar aprovação tardia ${leg.id}:`,
                err,
              );
            }
          }
        }
        await db
          .update(orders)
          .set({ status: "refunded", updatedAt: now })
          .where(eq(orders.id, orderId));
        return {
          orderStatus: "refunded",
          reservationStatus: currentRes.status,
          refundedLegs,
          cancelledLegs,
          accessEmailSent: false,
        };
      }
    }
  }

  if (allApproved) {
    nextOrderStatus = "paid";
    nextReservationStatus = "confirmed";
  } else if (hasFailure) {
    // Em pedidos com falha parcial/total, cancela pendentes e estorna aprovadas.
    for (const leg of legs) {
      if (leg.status === "approved" && leg.mpOrderId) {
        try {
          await mpClient.refundOrder(leg.mpOrderId, crypto.randomUUID());
          await db
            .update(paymentLegs)
            .set({
              status: "refunded",
              refundedAt: now,
              updatedAt: now,
            })
            .where(eq(paymentLegs.id, leg.id));
          refundedLegs.push(leg.id);
        } catch (err) {
          console.error(
            `[reconcile] falha ao estornar perna ${leg.id} (mp=${leg.mpOrderId}):`,
            err,
          );
        }
      } else if (
        (leg.status === "pending" || leg.status === "creating") &&
        leg.mpOrderId
      ) {
        try {
          await mpClient.cancelOrder(leg.mpOrderId, crypto.randomUUID());
        } catch (err) {
          console.error(
            `[reconcile] falha ao cancelar perna ${leg.id} (mp=${leg.mpOrderId}):`,
            err,
          );
        }
        await db
          .update(paymentLegs)
          .set({
            status: "cancelled",
            cancelledAt: now,
            updatedAt: now,
          })
          .where(eq(paymentLegs.id, leg.id));
        cancelledLegs.push(leg.id);
      }
    }

    legs = await db
      .select()
      .from(paymentLegs)
      .where(eq(paymentLegs.orderId, orderId));

    const anyRefunded = legs.some((l) => l.status === "refunded");
    const anyExpired = legs.some((l) => l.status === "expired");
    const anyRejected = legs.some((l) => l.status === "rejected");

    if (anyRefunded) {
      nextOrderStatus = "refunded";
      nextReservationStatus = anyExpired ? "expired" : "released";
    } else if (anyExpired) {
      nextOrderStatus = "expired";
      nextReservationStatus = "expired";
    } else if (anyRejected) {
      nextOrderStatus = "failed";
      nextReservationStatus = "released";
    } else {
      nextOrderStatus = "cancelled";
      nextReservationStatus = "released";
    }
  } else if (someApproved) {
    nextOrderStatus = "partial";
    nextReservationStatus = "active";
  } else {
    nextOrderStatus = "pending";
    nextReservationStatus = "active";
  }

  await db
    .update(orders)
    .set({ status: nextOrderStatus, updatedAt: now })
    .where(eq(orders.id, orderId));

  await db
    .update(reservations)
    .set({ status: nextReservationStatus, updatedAt: now })
    .where(eq(reservations.orderId, orderId));

  let accessEmailSent = false;
  if (nextOrderStatus === "paid") {
    try {
      const emailRes = await sendOrderAccessEmailIfEligible(
        db,
        orderId,
        emailSender,
      );
      accessEmailSent = emailRes.sent;
    } catch (err) {
      console.error(
        `[reconcile] erro ao enviar e-mail de acesso do pedido ${orderId}:`,
        err,
      );
    }
  }

  return {
    orderStatus: nextOrderStatus,
    reservationStatus: nextReservationStatus,
    refundedLegs,
    cancelledLegs,
    accessEmailSent,
  };
}

/**
 * Reconsulta na API do Mercado Pago as pernas ainda pendentes de um pedido.
 * Usada antes de expirar uma reserva, para não liberar a vaga de quem já pagou
 * caso o webhook tenha se perdido. Retorna se alguma perna mudou de status.
 * Lança erro se a API não responder: quem chama deve tentar de novo depois.
 */
export async function refreshPendingLegsFromMercadoPago(params: {
  db: AppDatabase;
  mpClient: MercadoPagoClient;
  orderId: string;
  now?: Date;
}): Promise<{ changed: boolean }> {
  const { db, mpClient, orderId } = params;
  const now = params.now ?? new Date();

  const legs = await db
    .select()
    .from(paymentLegs)
    .where(eq(paymentLegs.orderId, orderId));

  let changed = false;
  for (const leg of legs) {
    if (!leg.mpOrderId) continue;
    if (leg.status !== "pending" && leg.status !== "creating") continue;

    const mpOrder = await mpClient.getOrder(leg.mpOrderId);
    const payment = extractPrimaryPayment(mpOrder);
    const next = mapMpStatusToLegStatus(
      mpOrder.status,
      payment?.status,
      payment?.status_detail ?? mpOrder.status_detail,
    );
    if (next === leg.status) continue;

    // Nunca aprova se o valor da API divergir do cobrado localmente.
    if (
      next === "approved" &&
      extractOrderAmountCents(mpOrder) !== leg.chargedAmountCents
    ) {
      console.error(
        `[refresh] divergência de valor na perna ${leg.id}; não aprovada.`,
      );
      continue;
    }

    await db
      .update(paymentLegs)
      .set({
        status: next,
        statusDetail:
          payment?.status_detail ?? mpOrder.status_detail ?? leg.statusDetail,
        paidAt: next === "approved" ? leg.paidAt ?? now : leg.paidAt,
        updatedAt: now,
      })
      .where(eq(paymentLegs.id, leg.id));
    changed = true;
  }

  return { changed };
}
