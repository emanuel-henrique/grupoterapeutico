import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { orders, reservations } from "@/db/schema";
import { executeCheckout } from "@/lib/checkout/service";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 4 — Cartão com token, parcelas verificadas na API e zero PAN/CVV", () => {
  it("aprova cartão de teste, confere valor das parcelas na API e envia e-mail", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient();
      const email = createMockEmailSender();

      const res = await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "card",
          card: {
            token: "tok_test_approved_12345",
            paymentMethodId: "visa",
            issuerId: "25",
            installments: 3,
          },
          // Cliente tenta enviar preço falso — servidor deve ignorar e usar lote (19700) + juros da API.
          totalAmountCents: 100,
        },
      });

      expect(res.status).toBe("paid");
      expect(res.reservationStatus).toBe("confirmed");
      expect(res.expectedTotalCents).toBe(19700);
      // Mock aplica 2% * 3 = 6% de juros para 3x: 197 * 1.06 = 208.82 -> 20882 centavos
      expect(res.chargedTotalCents).toBe(20882);
      expect(email.sent).toHaveLength(1);

      const sentPayload = mp.createdOrders[0].input;
      expect(sentPayload.totalAmountCents).toBe(20882);
      expect(sentPayload.payment.method).toBe("card");
      if (sentPayload.payment.method === "card") {
        expect(sentPayload.payment.token).toBe("tok_test_approved_12345");
        expect(Object.keys(sentPayload.payment)).not.toContain("cardNumber");
        expect(Object.keys(sentPayload.payment)).not.toContain("cvv");
      }
      expect(mp.createdOrders[0].idempotencyKey).toBeTruthy();
    } finally {
      await pg.close();
    }
  });

  it("recusa cartão rejeitado, libera vaga e não envia e-mail de acesso", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient({
        onCreateOrder: (input) => ({
          id: "ORD-REJ-1",
          external_reference: input.externalReference,
          status: "failed",
          status_detail: "cc_rejected_insufficient_amount",
          total_amount: (input.totalAmountCents / 100).toFixed(2),
          transactions: {
            payments: [
              {
                id: "PAY-REJ-1",
                amount: (input.totalAmountCents / 100).toFixed(2),
                status: "rejected",
                status_detail: "cc_rejected_insufficient_amount",
              },
            ],
          },
        }),
      });
      const email = createMockEmailSender();

      const res = await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "card",
          card: {
            token: "tok_test_rejected_12345",
            paymentMethodId: "visa",
            installments: 1,
          },
        },
      });

      expect(res.status).toBe("failed");
      expect(res.reservationStatus).toBe("released");
      expect(email.sent).toHaveLength(0);

      const [dbOrder] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, res.orderId));
      const [dbRes] = await db
        .select()
        .from(reservations)
        .where(eq(reservations.orderId, res.orderId));
      expect(dbOrder.status).toBe("failed");
      expect(dbRes.status).toBe("released");
    } finally {
      await pg.close();
    }
  });
});
