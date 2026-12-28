import { describe, expect, it } from "vitest";
import { groupConfig } from "@/config/group";
import { executeCheckout } from "@/lib/checkout/service";
import { expireOverdueReservations } from "@/lib/jobs/expire-reservations";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import {
  VALID_ADDRESS,
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 6 — Boleto (endereço, link, vencimento e reserva)", () => {
  it("mantém a vaga reservada cobrindo a data de vencimento e libera depois dela", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const dueDate = new Date(Date.now() + 3 * 86_400_000);
      const mp = createMockMpClient({
        onCreateOrder: (input) => ({
          id: "ORD-BOL-1",
          external_reference: input.externalReference,
          status: "action_required",
          status_detail: "waiting_payment",
          total_amount: "197.00",
          transactions: {
            payments: [
              {
                id: "PAY-BOL-1",
                amount: "197.00",
                status: "pending",
                status_detail: "waiting_payment",
                date_of_expiration: dueDate.toISOString(),
                payment_method: {
                  id: "boleto",
                  type: "ticket",
                  ticket_url: "https://www.mercadopago.com.br/boleto/1",
                  digitable_line: "23793381286000000000300000000400199990000019700",
                },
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
          paymentMode: "boleto",
          address: VALID_ADDRESS,
        },
      });

      expect(res.status).toBe("pending");
      expect(res.legs[0].boletoUrl).toContain("boleto");
      expect(new Date(res.reservationExpiresAt).getTime()).toBeGreaterThanOrEqual(
        dueDate.getTime() - 1000,
      );

      // 1 dia antes do vencimento: vaga ainda reservada
      const beforeDue = new Date(dueDate.getTime() - 86_400_000);
      const availBefore = await listActiveBatchesWithAvailability(db, beforeDue);
      expect(
        availBefore.find((b) => b.id === batch1Id)!.activeReservationsCount,
      ).toBe(1);

      // Logo após o vencimento: a vaga continua reservada (prazo de compensação).
      const justAfterDue = new Date(dueDate.getTime() + 60_000);
      const early = await expireOverdueReservations({
        db,
        mpClient: mp.client,
        now: justAfterDue,
      });
      expect(early.released).toBe(0);
      expect(
        (await listActiveBatchesWithAvailability(db, justAfterDue)).find(
          (b) => b.id === batch1Id,
        )!.activeReservationsCount,
      ).toBe(1);

      // Depois do vencimento + compensação: a rotina libera a vaga.
      const afterDue = new Date(
        dueDate.getTime() +
          groupConfig.payments.boletoCompensationDays * 86_400_000 +
          60_000,
      );
      const job = await expireOverdueReservations({
        db,
        mpClient: mp.client,
        now: afterDue,
      });
      expect(job.released).toBe(1);

      const availAfter = await listActiveBatchesWithAvailability(db, afterDue);
      expect(
        availAfter.find((b) => b.id === batch1Id)!.activeReservationsCount,
      ).toBe(0);
    } finally {
      await pg.close();
    }
  });
});
