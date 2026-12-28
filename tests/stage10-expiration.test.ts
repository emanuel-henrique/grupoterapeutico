import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { orders, reservations } from "@/db/schema";
import { executeCheckout } from "@/lib/checkout/service";
import { expireOverdueReservations } from "@/lib/jobs/expire-reservations";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 10 — Expiração de reservas e estorno da perna aprovada", () => {
  it("libera vaga vencida, cancela perna pendente e estorna perna já aprovada no Cartão + Pix", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient();
      const email = createMockEmailSender();
      const now = new Date();

      const splitRes = await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        now,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "card_pix",
          cardAmountCents: 10000,
          pixAmountCents: 9700,
          card: {
            token: "tok_expire_split_123",
            paymentMethodId: "visa",
            installments: 1,
          },
        },
      });

      const [cardOrderId, pixOrderId] = Array.from(mp.ordersById.keys());
      expect(splitRes.status).toBe("partial");

      // Avança o relógio além do vencimento do Pix
      const futureAfterExpiry = new Date(
        new Date(splitRes.reservationExpiresAt).getTime() + 60_000,
      );

      const summary = await expireOverdueReservations({
        db,
        mpClient: mp.client,
        now: futureAfterExpiry,
      });

      expect(summary.released).toBe(1);
      expect(summary.refundedLegs).toBe(1);
      expect(summary.cancelledLegs).toBe(1);
      expect(mp.refundedIds).toContain(cardOrderId);
      expect(mp.cancelledIds).toContain(pixOrderId);

      const [dbOrder] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, splitRes.orderId));
      const [dbRes] = await db
        .select()
        .from(reservations)
        .where(eq(reservations.orderId, splitRes.orderId));
      expect(dbOrder.status).toBe("refunded");
      expect(dbRes.status).toBe("expired");

      const avail = await listActiveBatchesWithAvailability(
        db,
        futureAfterExpiry,
      );
      const b1 = avail.find((b) => b.id === batch1Id)!;
      expect(b1.availableSpots).toBe(b1.capacity);
      expect(email.sent).toHaveLength(0);
    } finally {
      await pg.close();
    }
  });
});
