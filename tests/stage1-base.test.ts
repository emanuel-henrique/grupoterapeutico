import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupConfig } from "@/config/group";
import {
  apiAmountToCents,
  centsToApiAmount,
  formatCentsBRL,
  parseBRLInputToCents,
} from "@/lib/money";
import { validateCheckoutPayload } from "@/lib/validation";

describe("Etapa 1 — Base, configuração, LGPD e aceite obrigatório", () => {
  it("configura nome do grupo e valores de exemplo em arquivo central", () => {
    expect(groupConfig.name).toBe("Reconectar SER");
    expect(groupConfig.sampleBatches).toHaveLength(2);
    expect(groupConfig.coverImage).toBe("/reconectar-ser-cover.svg");
    const coverPath = path.join(process.cwd(), "public", "reconectar-ser-cover.svg");
    expect(fs.existsSync(coverPath)).toBe(true);
  });

  it("manipula dinheiro sempre em centavos inteiros sem float", () => {
    expect(centsToApiAmount(19700)).toBe("197.00");
    expect(centsToApiAmount(9950)).toBe("99.50");
    expect(apiAmountToCents("197.50")).toBe(19750);
    expect(apiAmountToCents("200")).toBe(20000);
    expect(parseBRLInputToCents("R$ 1.234,56")).toBe(123456);
    expect(parseBRLInputToCents("97,5")).toBe(9750);
    expect(formatCentsBRL(19700)).toContain("197,00");
  });

  it("exige aceite explícito dos termos e da política de privacidade", () => {
    const res = validateCheckoutPayload(
      {
        batchId: "00000000-0000-4000-8000-000000000001",
        buyerName: "Maria Silva",
        buyerEmail: "maria@exemplo.com.br",
        buyerEmailConfirm: "maria@exemplo.com.br",
        buyerDocument: "52998224725",
        buyerPhone: "(11) 98765-4321",
        acceptedTerms: false,
        acceptedPrivacy: false,
        paymentMode: "pix",
      },
      { requireCardToken: false },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.fieldErrors.acceptedTerms).toBeTruthy();
      expect(res.fieldErrors.acceptedPrivacy).toBeTruthy();
    }
  });

  it("contém páginas de Termos e Privacidade (LGPD) e viewport mobile", () => {
    const termos = fs.readFileSync(
      path.join(process.cwd(), "src/app/termos/page.tsx"),
      "utf8",
    );
    const privacidade = fs.readFileSync(
      path.join(process.cwd(), "src/app/privacidade/page.tsx"),
      "utf8",
    );
    const layout = fs.readFileSync(
      path.join(process.cwd(), "src/app/layout.tsx"),
      "utf8",
    );

    expect(termos).toContain("reembolso");
    expect(privacidade).toContain("LGPD");
    expect(privacidade).toContain("Base legal");
    expect(privacidade).toContain("Prazo de guarda");
    expect(privacidade).toContain("não passam nem são armazenados");
    expect(layout).toContain("pt-BR");
    expect(layout).toContain("device-width");
  });
});
