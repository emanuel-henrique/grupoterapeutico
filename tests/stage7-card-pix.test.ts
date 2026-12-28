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

describe("Etapa 7 — Cartão + Pix (soma exata, duas pernas e estorno automático)", () => {
  it("não libera acesso com apenas uma perna paga e libera quando ambas aprovam", async () => {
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
          paymentMode: "card_pix",
          cardAmountCents: 10000,
          pixAmountCents: 9700,
          card: {
            token: "tok_split_approved_123",
            paymentMethodId: "visa",
            installments: 1,
          },
        },
      });

      // Cartão aprovou, Pix ainda pendente => pedido 'partial' e ZERO e-mail!
      expect(res.status).toBe("partial");
      expect(res.legs).toHaveLength(2);
      expect(email.sent).toHaveLength(0);

      // Aprova a perna do Pix via webhook
      const pixOrderId = Array.from(mp.ordersById.keys())[1];
      const pixMp = mp.ordersById.get(pixOrderId)!;
      mp.ordersById.set(pixOrderId, {
        ...pixMp,
        status: "processed",
        status_detail: "accredited",
        transactions: {
          payments: [
            {
              ...pixMp.transactions!.payments![0],
              status: "processed",
              status_detail: "accredited",
            },
          ],
        },
      });

      const secret = "whsec_split";
      const ts = String(Math.floor(Date.now() / 1000));
      const reqId = "req-split-1";
      const v1 = computeMercadoPagoSignature(
        buildMercadoPagoManifest({ dataId: pixOrderId, requestId: reqId, ts }),
        secret,
      );

      const wh = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: pixOrderId,
          queryTopic: "order",
          body: { id: "notif-split-1", type: "order", data: { id: pixOrderId } },
          webhookSecret: secret,
        },
      });

      expect(wh.orderStatus).toBe("paid");
      expect(email.sent).toHaveLength(1);
    } finally {
      await pg.close();
    }
  });

  it("se a perna do Pix expirar/falhar, estorna automaticamente a perna do cartão aprovada", async () => {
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
          paymentMode: "card_pix",
          cardAmountCents: 10000,
          pixAmountCents: 9700,
          card: {
            token: "tok_split_refund_123",
            paymentMethodId: "visa",
            installments: 1,
          },
        },
      });

      expect(res.status).toBe("partial");
      const [cardOrderId, pixOrderId] = Array.from(mp.ordersById.keys());
      const pixMp = mp.ordersById.get(pixOrderId)!;
      mp.ordersById.set(pixOrderId, {
        ...pixMp,
        status: "expired",
        status_detail: "expired",
        transactions: {
          payments: [
            {
              ...pixMp.transactions!.payments![0],
              status: "expired",
              status_detail: "expired",
            },
          ],
        },
      });

      const secret = "whsec_split_2";
      const ts = String(Math.floor(Date.now() / 1000));
      const reqId = "req-split-exp";
      const v1 = computeMercadoPagoSignature(
        buildMercadoPagoManifest({ dataId: pixOrderId, requestId: reqId, ts }),
        secret,
      );

      const wh = await processMercadoPagoWebhook({
        db,
        mpClient: mp.client,
        emailSender: email.sender,
        input: {
          xSignature: `ts=${ts},v1=${v1}`,
          xRequestId: reqId,
          queryDataId: pixOrderId,
          queryTopic: "order",
          body: { id: "notif-split-exp", type: "order", data: { id: pixOrderId } },
          webhookSecret: secret,
        },
      });

      expect(wh.orderStatus).toBe("refunded");
      expect(mp.refundedIds).toContain(cardOrderId);
      expect(email.sent).toHaveLength(0);
    } finally {
      await pg.close();
    }
  });
});
