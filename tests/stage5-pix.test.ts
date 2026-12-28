import { describe, expect, it } from "vitest";
import { executeCheckout } from "@/lib/checkout/service";
import {
  buildMercadoPagoManifest,
  computeMercadoPagoSignature,
} from "@/lib/mercadopago/signature";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import { processMercadoPagoWebhook } from "@/lib/webhooks/processor";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 5 — Pix (QR Code, copia e cola, reserva e aprovação via webhook)", () => {
  it("cria Pix mantendo a vaga reservada até expiração e confirma ao aprovar", async () => {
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
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "pix",
        },
      });

      expect(res.status).toBe("pending");
      expect(res.reservationStatus).toBe("active");
      expect(res.legs[0].pixQrCode).toContain("PIX-CODE");
      expect(res.legs[0].pixQrCodeBase64).toBeTruthy();
      expect(email.sent).toHaveLength(0);

      // Vaga continua reservada enquanto pendente
      const availPending = await listActiveBatchesWithAvailability(db, now);
      const b1Pending = availPending.find((b) => b.id === batch1Id)!;
      expect(b1Pending.activeReservationsCount).toBe(1);
      expect(b1Pending.availableSpots).toBe(b1Pending.capacity - 1);

      // Simula pagamento aprovado no Mercado Pago e webhook assinado
      const mpOrderId = Array.from(mp.ordersById.keys())[0];
      const existing = mp.ordersById.get(mpOrderId)!;
      mp.ordersById.set(mpOrderId, {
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

      const secret = "whsec_test_123";
      const ts = String(Math.floor(Date.now() / 1000));
      const reqId = "req-pix-1";
      const manifest = buildMercadoPagoManifest({
        dataId: mpOrderId,
        requestId: reqId,
        ts,
      });
      const v1 = computeMercadoPagoSignature(manifest, secret);

      const wh = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: mpOrderId,
          queryTopic: "order",
          body: { id: "notif-1", type: "order", data: { id: mpOrderId } },
          webhookSecret: secret,
        },
      });

      expect(wh.outcome).toBe("processed");
      expect(wh.orderStatus).toBe("paid");
      expect(email.sent).toHaveLength(1);

      const availPaid = await listActiveBatchesWithAvailability(db, now);
      const b1Paid = availPaid.find((b) => b.id === batch1Id)!;
      expect(b1Paid.confirmedCount).toBe(1);
      expect(b1Paid.activeReservationsCount).toBe(0);
    } finally {
      await pg.close();
    }
  });
});
