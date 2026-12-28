import { describe, expect, it } from "vitest";
import { isAuthorizedAdminEmail } from "@/lib/auth-policy";
import { executeCheckout } from "@/lib/checkout/service";
import { sendOrderAccessEmailIfEligible } from "@/lib/email/resend";
import {
  baseBuyerPayload,
  createMockEmailSender,
  createMockMpClient,
  createTestDb,
} from "./helpers";

describe("Etapa 9 — Entrega Resend e restrição de acesso ao painel", () => {
  it("permite somente o e-mail da responsável no painel", () => {
    const admin = "Responsavel@Exemplo.com.br";
    expect(isAuthorizedAdminEmail("responsavel@exemplo.com.br", admin)).toBe(true);
    expect(isAuthorizedAdminEmail("  RESPONSAVEL@exemplo.com.br ", admin)).toBe(true);
    expect(isAuthorizedAdminEmail("outra@exemplo.com.br", admin)).toBe(false);
    expect(isAuthorizedAdminEmail("", admin)).toBe(false);
    expect(isAuthorizedAdminEmail(null, admin)).toBe(false);
    expect(isAuthorizedAdminEmail("responsavel@exemplo.com.br", undefined)).toBe(false);
  });

  it("nunca envia e-mail de acesso se o pedido não estiver pago", async () => {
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
          paymentMode: "pix",
        },
      });

      const attempt = await sendOrderAccessEmailIfEligible(
        db,
        res.orderId,
        email.sender,
      );
      expect(attempt.sent).toBe(false);
      expect(attempt.skippedReason).toBe("order_not_paid");
      expect(email.sent).toHaveLength(0);
    } finally {
      await pg.close();
    }
  });
});
