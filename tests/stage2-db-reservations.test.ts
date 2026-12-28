import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { batches } from "@/db/schema";
import {
  SoldOutError,
  createOrderWithReservation,
  listActiveBatchesWithAvailability,
} from "@/lib/reservations";
import { VALID_CPF, createTestDb } from "./helpers";

describe("Etapa 2 — Banco e reserva transacional de vagas", () => {
  it("duas compras simultâneas não ultrapassam o limite de vagas (capacity = 1)", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      await db
        .update(batches)
        .set({ capacity: 1 })
        .where(eq(batches.id, batch1Id));

      const future = new Date(Date.now() + 30 * 60_000);
      const now = new Date();

      const makeAttempt = (suffix: string) =>
        createOrderWithReservation(db, {
          batchId: batch1Id,
          externalReference: `RSER-RACE-${suffix}`,
          buyerName: `Compradora ${suffix}`,
          buyerEmail: `buyer${suffix}@exemplo.com.br`,
          buyerDocument: VALID_CPF,
          buyerDocumentType: "cpf",
          buyerPhone: "11987654321",
          addressJson: null,
          paymentMode: "pix",
          reservationExpiresAt: future,
          termsAcceptedAt: now,
          privacyAcceptedAt: now,
          legs: [
            {
              method: "pix",
              amountCents: 19700,
              chargedAmountCents: 19700,
              installments: 1,
              idempotencyKey: crypto.randomUUID(),
              expiresAt: future,
            },
          ],
          now,
        });

      const results = await Promise.allSettled([
        makeAttempt("A"),
        makeAttempt("B"),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        SoldOutError,
      );

      const avail = await listActiveBatchesWithAvailability(db, now);
      const b1 = avail.find((b) => b.id === batch1Id)!;
      expect(b1.availableSpots).toBe(0);
      expect(b1.activeReservationsCount).toBe(1);
    } finally {
      await pg.close();
    }
  });
});
