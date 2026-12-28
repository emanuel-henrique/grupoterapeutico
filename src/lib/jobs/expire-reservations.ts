import crypto from "node:crypto";
import { and, eq, lte } from "drizzle-orm";
import type { AppDatabase } from "@/db/types";
import { orders, paymentLegs, reservations } from "@/db/schema";
import type { MercadoPagoClient } from "@/lib/mercadopago/client";
import {
  reconcileOrderState,
  refreshPendingLegsFromMercadoPago,
} from "@/lib/checkout/reconcile";

export interface ExpirationJobSummary {
  scanned: number;
  released: number;
  refundedLegs: number;
  cancelledLegs: number;
  /** Reservas vencidas cujo pagamento a API mostrou como concluído/encerrado. */
  reconciled: number;
  errors: Array<{ orderId: string; legId?: string; message: string }>;
}

/**
 * Rotina agendada (Vercel Cron) para expirar reservas vencidas:
 * - Libera a vaga para o lote.
 * - Em pedidos Cartão + Pix com uma perna já aprovada, dispara estorno automático dessa perna.
 * - Em pernas ainda pendentes, solicita cancelamento no Mercado Pago.
 */
export async function expireOverdueReservations(params: {
  db: AppDatabase;
  mpClient: MercadoPagoClient;
  now?: Date;
  limit?: number;
}): Promise<ExpirationJobSummary> {
  const { db, mpClient } = params;
  const now = params.now ?? new Date();
  const limit = params.limit ?? 100;

  const summary: ExpirationJobSummary = {
    scanned: 0,
    released: 0,
    refundedLegs: 0,
    cancelledLegs: 0,
    reconciled: 0,
    errors: [],
  };

  const overdue = await db
    .select()
    .from(reservations)
    .where(
      and(eq(reservations.status, "active"), lte(reservations.expiresAt, now)),
    )
    .limit(limit);

  summary.scanned = overdue.length;

  for (const res of overdue) {
    // Antes de liberar a vaga, confirma na API se o pagamento não foi aprovado
    // sem que o webhook chegasse. Se a API falhar, tenta de novo na próxima execução.
    try {
      const { changed } = await refreshPendingLegsFromMercadoPago({
        db,
        mpClient,
        orderId: res.orderId,
        now,
      });
      if (changed) {
        const result = await reconcileOrderState({
          db,
          orderId: res.orderId,
          mpClient,
          now,
        });
        if (result.reservationStatus !== "active") {
          summary.reconciled += 1;
          continue;
        }
      }
    } catch (err) {
      summary.errors.push({
        orderId: res.orderId,
        message:
          err instanceof Error
            ? `Reconsulta ao Mercado Pago falhou; reserva mantida: ${err.message}`
            : "Reconsulta ao Mercado Pago falhou; reserva mantida.",
      });
      continue;
    }

    try {
      await db.transaction(async (tx) => {
        const [lockedRes] = await tx
          .select()
          .from(reservations)
          .where(eq(reservations.id, res.id))
          .for("update");

        if (
          !lockedRes ||
          lockedRes.status !== "active" ||
          lockedRes.expiresAt > now
        ) {
          return;
        }

        const [order] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, lockedRes.orderId))
          .limit(1);

        if (!order || order.status === "paid") {
          if (order?.status === "paid") {
            await tx
              .update(reservations)
              .set({ status: "confirmed", updatedAt: now })
              .where(eq(reservations.id, lockedRes.id));
          }
          return;
        }

        const legs = await tx
          .select()
          .from(paymentLegs)
          .where(eq(paymentLegs.orderId, order.id));

        let anyRefunded = false;

        for (const leg of legs) {
          if (leg.status === "approved" && leg.mpOrderId) {
            try {
              await mpClient.refundOrder(leg.mpOrderId, crypto.randomUUID());
              await tx
                .update(paymentLegs)
                .set({
                  status: "refunded",
                  refundedAt: now,
                  updatedAt: now,
                })
                .where(eq(paymentLegs.id, leg.id));
              summary.refundedLegs += 1;
              anyRefunded = true;
            } catch (err) {
              summary.errors.push({
                orderId: order.id,
                legId: leg.id,
                message:
                  err instanceof Error
                    ? err.message
                    : "Erro ao estornar perna aprovada.",
              });
            }
          } else if (leg.status === "pending" || leg.status === "creating") {
            if (leg.mpOrderId) {
              try {
                await mpClient.cancelOrder(leg.mpOrderId, crypto.randomUUID());
                summary.cancelledLegs += 1;
              } catch (err) {
                summary.errors.push({
                  orderId: order.id,
                  legId: leg.id,
                  message:
                    err instanceof Error
                      ? err.message
                      : "Erro ao cancelar perna pendente.",
                });
              }
            }
            await tx
              .update(paymentLegs)
              .set({
                status: "expired",
                cancelledAt: now,
                updatedAt: now,
              })
              .where(eq(paymentLegs.id, leg.id));
          }
        }

        await tx
          .update(reservations)
          .set({ status: "expired", updatedAt: now })
          .where(eq(reservations.id, lockedRes.id));

        await tx
          .update(orders)
          .set({
            status: anyRefunded ? "refunded" : "expired",
            updatedAt: now,
          })
          .where(eq(orders.id, order.id));

        summary.released += 1;
      });
    } catch (err) {
      summary.errors.push({
        orderId: res.orderId,
        message:
          err instanceof Error
            ? err.message
            : "Erro inesperado ao expirar reserva.",
      });
    }
  }

  return summary;
}
