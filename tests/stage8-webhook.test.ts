import { describe, expect, it } from "vitest";
import { executeCheckout } from "@/lib/checkout/service";
import {
  buildMercadoPagoManifest,
  computeMercadoPagoSignature,
} from "@/lib/mercadopago/signature";
import { processMercadoPagoWebhook } from "@/lib/webhooks/processor";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 8 — Webhook (assinatura x-signature, idempotência e consulta na API)", () => {
  it("rejeita assinatura falsa (401) e ignora notificação duplicada", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient();
      const email = createMockEmailSender();
      const secret = "super_secret_webhook_key";

      await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "pix",
        },
      });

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

      // Assinatura forjada => 401
      const forged = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: "ts=1700000000,v1=" + "a".repeat(64),
          xRequestId: "req-bad",
          queryDataId: mpOrderId,
          queryTopic: "order",
          body: { id: "notif-bad", type: "order", data: { id: mpOrderId } },
          webhookSecret: secret,
        },
      });
      expect(forged.httpStatus).toBe(401);
      expect(forged.outcome).toBe("invalid_signature");
      expect(email.sent).toHaveLength(0);

      // Assinatura válida => processa 1ª vez
      const ts = String(Math.floor(Date.now() / 1000));
      const reqId = "req-good-1";
      const v1 = computeMercadoPagoSignature(
        buildMercadoPagoManifest({ dataId: mpOrderId, requestId: reqId, ts }),
        secret,
      );

      const first = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: mpOrderId,
          queryTopic: "order",
          body: { id: "notif-good-1", type: "order", data: { id: mpOrderId } },
          webhookSecret: secret,
        },
      });
      expect(first.httpStatus).toBe(200);
      expect(first.outcome).toBe("processed");
      expect(email.sent).toHaveLength(1);

      // Reenvio idêntico => ignorado (idempotente), sem segundo e-mail
      const second = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: mpOrderId,
          queryTopic: "order",
          body: { id: "notif-good-1", type: "order", data: { id: mpOrderId } },
          webhookSecret: secret,
        },
      });
      expect(second.httpStatus).toBe(200);
      expect(second.outcome).toBe("duplicate");
      expect(email.sent).toHaveLength(1);
    } finally {
      await pg.close();
    }
  });

  it("bloqueia liberação se o valor devolvido pela API divergir do pedido", async () => {
    const { pg, db, batch1Id } = await createTestDb();
    try {
      const mp = createMockMpClient();
      const email = createMockEmailSender();
      const secret = "whsec_amount";

      await executeCheckout({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        rawBody: {
          ...baseBuyerPayload(batch1Id),
          paymentMode: "pix",
        },
      });

      const mpOrderId = Array.from(mp.ordersById.keys())[0];
      const existing = mp.ordersById.get(mpOrderId)!;
      mp.ordersById.set(mpOrderId, {
        ...existing,
        status: "processed",
        total_amount: "1.00",
        transactions: {
          payments: [
            {
              ...existing.transactions!.payments![0],
              amount: "1.00",
              status: "processed",
              status_detail: "accredited",
            },
          ],
        },
      });

      const ts = String(Math.floor(Date.now() / 1000));
      const reqId = "req-tampered";
      const v1 = computeMercadoPagoSignature(
        buildMercadoPagoManifest({ dataId: mpOrderId, requestId: reqId, ts }),
        secret,
      );

      const wh = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: mpOrderId,
          queryTopic: "order",
          body: { id: "notif-tampered", type: "order", data: { id: mpOrderId } },
          webhookSecret: secret,
        },
      });
      expect(wh.outcome).toBe("amount_mismatch");
      expect(email.sent).toHaveLength(0);
    } finally {
      await pg.close();
    }
  });
});
