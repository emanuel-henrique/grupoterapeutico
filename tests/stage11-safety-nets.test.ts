import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { batches, orders, paymentLegs, reservations } from "@/db/schema";
import type { MpOrderResponse } from "@/lib/mercadopago/client";
import { executeCheckout } from "@/lib/checkout/service";
import { reconcileOrderState } from "@/lib/checkout/reconcile";
import { expireOverdueReservations } from "@/lib/jobs/expire-reservations";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

function markApproved(map: Map<string, MpOrderResponse>, id: string) {
  const existing = map.get(id)!;
  map.set(id, {
    ...existing,
    status: "processed",
    status_detail: "accredited",
    transactions: {
      payments: [
        {
          ...existing.transactions!.payments![0],
          status: "processed",
          status_detail: "accredited",
        },
      ],
    },
  });
}

describe("Etapa 11 — Redes de segurança (webhook perdido e aprovação tardia)", () => {
  it("não libera a vaga se a API mostra o Pix pago mesmo sem webhook", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient();
      const email = createMockEmailSender();
      const now = new Date();

      const res = await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        now,
        rawBody: { ...baseBuyerPayload(batch1Id), paymentMode: "pix" },
      });

      // Pago no Mercado Pago, mas o webhook nunca chegou.
      markApproved(mp.ordersById, Array.from(mp.ordersById.keys())[0]);

      const after = new Date(
        new Date(res.reservationExpiresAt).getTime() + 60_000,
      );
      const summary = await expireOverdueReservations({
        db,
        mpClient: mp.client,
        now: after,
      });

      expect(summary.released).toBe(0);
      expect(summary.reconciled).toBe(1);
      expect(mp.cancelledIds).toHaveLength(0);

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, res.orderId));
      expect(order.status).toBe("paid");
    } finally {
      await pg.close();
    }
  });

  it("estorna uma aprovação tardia se a vaga liberada já foi vendida", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      await db
        .update(batches)
        .set({ capacity: 1 })
        .where(eq(batches.id, batch1Id));

      const mp = createMockMpClient();
      const email = createMockEmailSender();
      const now = new Date();

      const first = await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        now,
        rawBody: { ...baseBuyerPayload(batch1Id), paymentMode: "pix" },
      });
      const firstMpId = Array.from(mp.ordersById.keys())[0];

      // O Pix vence e a vaga volta ao lote.
      const after = new Date(
        new Date(first.reservationExpiresAt).getTime() + 60_000,
      );
      await expireOverdueReservations({ db, mpClient: mp.client, now: after });

      // Outra pessoa compra a única vaga, com cartão aprovado.
      await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        now: after,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          buyerEmail: "outra@exemplo.com.br",
          buyerEmailConfirm: "outra@exemplo.com.br",
          paymentMode: "card",
          card: { token: "tok_second_buyer", paymentMethodId: "visa", installments: 1 },
        },
      });

      // O primeiro Pix aparece aprovado depois do prazo.
      markApproved(mp.ordersById, firstMpId);
      // Simula o webhook gravando a perna como aprovada.
      await db
        .update(paymentLegs)
        .set({ status: "approved" })
        .where(eq(paymentLegs.orderId, first.orderId));

      const result = await reconcileOrderState({
        db,
        orderId: first.orderId,
        mpClient: mp.client,
        emailSender: email.sender,
        now: after,
      });

      expect(result.orderStatus).toBe("refunded");
      expect(mp.refundedIds).toContain(firstMpId);

      const confirmed = await db
        .select()
        .from(reservations)
        .where(eq(reservations.status, "confirmed"));
      expect(confirmed).toHaveLength(1);
    } finally {
      await pg.close();
    }
  });
});
