import { describe, expect, it } from "vitest";
import {
  validateCheckoutPayload,
  validateSplitMatchesBatchPrice,
} from "@/lib/validation";
import { VALID_ADDRESS, VALID_CNPJ, VALID_CPF, baseBuyerPayload } from "./helpers";

const BATCH_ID = "00000000-0000-4000-8000-000000000001";

describe("Etapa 3 — Validação de servidor (sem cobrar)", () => {
  it("recusa e-mail divergente", () => {
    const res = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        buyerEmailConfirm: "outro@exemplo.com.br",
        paymentMode: "pix",
      },
      { requireCardToken: false },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fieldErrors.buyerEmailConfirm).toContain("não coincidem");
    }
  });

  it("recusa CPF inválido e dígitos repetidos, e aceita CPF/CNPJ válidos", () => {
    for (const badDoc of ["111.111.111-11", "52998224720", "12345678901234"]) {
      const res = validateCheckoutPayload(
        {
          ...baseBuyerPayload(BATCH_ID),
          buyerDocument: badDoc,
          paymentMode: "pix",
        },
        { requireCardToken: false },
      );
      expect(res.ok).toBe(false);
    }

    const okCpf = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        buyerDocument: VALID_CPF,
        paymentMode: "pix",
      },
      { requireCardToken: false },
    );
    const okCnpj = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        buyerDocument: VALID_CNPJ,
        paymentMode: "pix",
      },
      { requireCardToken: false },
    );
    expect(okCpf.ok).toBe(true);
    expect(okCnpj.ok).toBe(true);
  });

  it("recusa soma errada ou valor zero no Cartão + Pix", () => {
    expect(validateSplitMatchesBatchPrice(19700, 10000, 9600).ok).toBe(false);
    expect(validateSplitMatchesBatchPrice(19700, 19700, 0).ok).toBe(false);
    expect(validateSplitMatchesBatchPrice(19700, 10000, 9700).ok).toBe(true);
  });

  it("exige endereço completo para Boleto", () => {
    const missing = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        paymentMode: "boleto",
      },
      { requireCardToken: false },
    );
    expect(missing.ok).toBe(false);

    const ok = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        paymentMode: "boleto",
        address: VALID_ADDRESS,
      },
      { requireCardToken: false },
    );
    expect(ok.ok).toBe(true);
  });

  it("rejeita payload contendo número do cartão ou CVV", () => {
    const withPan = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        paymentMode: "card",
        card: {
          token: "tok_1234567890",
          paymentMethodId: "visa",
          installments: 1,
          cardNumber: "4111111111111111",
        },
      },
      { requireCardToken: true },
    );
    expect(withPan.ok).toBe(false);

    const withCvv = validateCheckoutPayload(
      {
        ...baseBuyerPayload(BATCH_ID),
        paymentMode: "card",
        card: {
          token: "tok_1234567890",
          paymentMethodId: "visa",
          installments: 1,
          cvv: "123",
        },
      },
      { requireCardToken: true },
    );
    expect(withCvv.ok).toBe(false);
  });
});
