import { z } from "zod";
import { groupConfig } from "@/config/group";
import {
  isValidBrazilianPhone,
  isValidCEP,
  normalizeBrazilianPhone,
  onlyDigits,
  validateBrazilianDocument,
} from "@/lib/documents";

/**
 * Chaves proibidas que jamais devem chegar ao servidor (dados brutos de cartão).
 */
const FORBIDDEN_CARD_KEYS = new Set([
  "cardnumber",
  "card_number",
  "number",
  "pan",
  "cvv",
  "cvc",
  "securitycode",
  "security_code",
  "expirationmonth",
  "expiration_month",
  "expirationyear",
  "expiration_year",
  "expirationdate",
  "expiration_date",
]);

export function findForbiddenCardField(
  input: unknown,
  path = "",
): string | null {
  if (!input || typeof input !== "object") return null;
  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const found = findForbiddenCardField(input[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }

  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    // "streetNumber" ou "number" dentro de endereço são permitidos apenas no contexto "address"
    const isAddressNumber =
      lower === "number" && (path === "address" || path.endsWith(".address"));
    if (!isAddressNumber && FORBIDDEN_CARD_KEYS.has(lower)) {
      return path ? `${path}.${key}` : key;
    }
    const found = findForbiddenCardField(value, path ? `${path}.${key}` : key);
    if (found) return found;
  }
  return null;
}

const BRAZILIAN_STATES = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;

export const addressSchema = z.object({
  zipCode: z
    .string()
    .trim()
    .refine(isValidCEP, "CEP inválido. Informe 8 dígitos.")
    .transform(onlyDigits),
  streetName: z
    .string()
    .trim()
    .min(3, "Informe o nome da rua.")
    .max(120, "Rua muito longa."),
  streetNumber: z
    .string()
    .trim()
    .min(1, "Informe o número.")
    .max(20, "Número muito longo."),
  complement: z.string().trim().max(80).optional().default(""),
  neighborhood: z
    .string()
    .trim()
    .min(2, "Informe o bairro.")
    .max(80, "Bairro muito longo."),
  city: z
    .string()
    .trim()
    .min(2, "Informe a cidade.")
    .max(80, "Cidade muito longa."),
  federalUnit: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (val) => (BRAZILIAN_STATES as readonly string[]).includes(val),
      "UF inválida.",
    ),
});

export const cardMetaSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(10, "Token do cartão ausente ou inválido.")
      .max(256, "Token do cartão inválido."),
    paymentMethodId: z
      .string()
      .trim()
      .min(2, "Bandeira do cartão inválida.")
      .max(40),
    issuerId: z.string().trim().max(40).optional().nullable(),
    installments: z
      .number()
      .int("Número de parcelas deve ser inteiro.")
      .min(1, "Número mínimo de parcelas é 1.")
      .max(
        groupConfig.payments.maxInstallments,
        `Número máximo de parcelas é ${groupConfig.payments.maxInstallments}.`,
      ),
  })
  .strict();

const buyerBaseSchema = z.object({
  batchId: z.string().uuid("Lote inválido."),
  buyerName: z
    .string()
    .trim()
    .min(3, "Informe seu nome completo.")
    .max(120, "Nome muito longo.")
    .refine(
      (name) => name.split(/\s+/).filter(Boolean).length >= 2,
      "Informe nome e sobrenome.",
    ),
  buyerEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Informe um e-mail válido.")
    .max(160),
  buyerEmailConfirm: z
    .string()
    .trim()
    .toLowerCase()
    .email("Confirme seu e-mail corretamente.")
    .max(160),
  buyerDocument: z
    .string()
    .trim()
    .min(11, "Informe um CPF ou CNPJ válido."),
  buyerPhone: z
    .string()
    .trim()
    .refine(isValidBrazilianPhone, "Informe um telefone brasileiro com DDD.")
    .transform(normalizeBrazilianPhone),
  acceptedTerms: z.literal(true, {
    error: "É obrigatório aceitar os Termos de Uso.",
  }),
  acceptedPrivacy: z.literal(true, {
    error: "É obrigatório aceitar a Política de Privacidade.",
  }),
  paymentMode: z.enum(["card", "pix", "boleto", "card_pix"]),
  address: addressSchema.optional().nullable(),
  card: cardMetaSchema.optional().nullable(),
  cardAmountCents: z
    .number()
    .int("O valor do cartão deve estar em centavos inteiros.")
    .optional(),
  pixAmountCents: z
    .number()
    .int("O valor do Pix deve estar em centavos inteiros.")
    .optional(),
});

export const checkoutBaseSchema = buyerBaseSchema.superRefine((data, ctx) => {
  if (data.buyerEmail !== data.buyerEmailConfirm) {
    ctx.addIssue({
      code: "custom",
      path: ["buyerEmailConfirm"],
      message: "Os e-mails informados não coincidem.",
    });
  }

  const doc = validateBrazilianDocument(data.buyerDocument);
  if (!doc.valid || !doc.type) {
    ctx.addIssue({
      code: "custom",
      path: ["buyerDocument"],
      message: "CPF ou CNPJ inválido.",
    });
  }

  if (data.paymentMode === "boleto" && !data.address) {
    ctx.addIssue({
      code: "custom",
      path: ["address"],
      message: "O endereço completo é obrigatório para emissão de boleto.",
    });
  }

  if (data.paymentMode === "card_pix") {
    if (
      typeof data.cardAmountCents !== "number" ||
      typeof data.pixAmountCents !== "number"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["cardAmountCents"],
        message: "Informe quanto será pago no Cartão e quanto será pago no Pix.",
      });
    } else if (data.cardAmountCents <= 0 || data.pixAmountCents <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["cardAmountCents"],
        message: "No Cartão + Pix, ambos os valores devem ser maiores que R$ 0,00.",
      });
    }
  }
});

/**
 * Schema completo usado na criação real de pagamento (exige `card` quando modo envolve cartão).
 */
export const checkoutChargeSchema = checkoutBaseSchema.superRefine(
  (data, ctx) => {
    if (
      (data.paymentMode === "card" || data.paymentMode === "card_pix") &&
      !data.card
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["card"],
        message: "Os dados seguros (token) do cartão são obrigatórios.",
      });
    }
  },
);

export type ValidatedCheckoutInput = z.infer<typeof checkoutBaseSchema> & {
  documentDigits: string;
  documentType: "cpf" | "cnpj";
};

export interface ValidationFailure {
  ok: false;
  error: string;
  fieldErrors: Record<string, string>;
}

export interface ValidationSuccess {
  ok: true;
  data: ValidatedCheckoutInput;
}

export function validateCheckoutPayload(
  rawBody: unknown,
  options: { requireCardToken: boolean },
): ValidationSuccess | ValidationFailure {
  const forbidden = findForbiddenCardField(rawBody);
  if (forbidden) {
    return {
      ok: false,
      error:
        "Por segurança, número do cartão, validade e CVV não podem ser enviados ao servidor.",
      fieldErrors: { [forbidden]: "Campo proibido no servidor." },
    };
  }

  const schema = options.requireCardToken
    ? checkoutChargeSchema
    : checkoutBaseSchema;
  const parsed = schema.safeParse(rawBody);

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "form";
      if (!fieldErrors[key]) {
        fieldErrors[key] = issue.message;
      }
    }
    const firstMessage =
      parsed.error.issues[0]?.message || "Dados do checkout inválidos.";
    return {
      ok: false,
      error: firstMessage,
      fieldErrors,
    };
  }

  const doc = validateBrazilianDocument(parsed.data.buyerDocument);
  if (!doc.valid || !doc.type) {
    return {
      ok: false,
      error: "CPF ou CNPJ inválido.",
      fieldErrors: { buyerDocument: "CPF ou CNPJ inválido." },
    };
  }

  return {
    ok: true,
    data: {
      ...parsed.data,
      documentDigits: doc.digits,
      documentType: doc.type,
    },
  };
}

/**
 * Confere a soma exata do modo Cartão + Pix contra o preço real do lote no servidor.
 */
export function validateSplitMatchesBatchPrice(
  batchPriceCents: number,
  cardAmountCents: number | undefined,
  pixAmountCents: number | undefined,
): { ok: true; cardAmountCents: number; pixAmountCents: number } | { ok: false; error: string } {
  if (
    typeof cardAmountCents !== "number" ||
    typeof pixAmountCents !== "number" ||
    !Number.isInteger(cardAmountCents) ||
    !Number.isInteger(pixAmountCents)
  ) {
    return {
      ok: false,
      error: "Valores de Cartão e Pix devem estar em centavos inteiros.",
    };
  }
  if (cardAmountCents <= 0 || pixAmountCents <= 0) {
    return {
      ok: false,
      error: "No Cartão + Pix, ambos os valores devem ser maiores que zero.",
    };
  }
  if (cardAmountCents + pixAmountCents !== batchPriceCents) {
    return {
      ok: false,
      error:
        "A soma de Cartão + Pix precisa ser exatamente igual ao preço do lote.",
    };
  }
  return { ok: true, cardAmountCents, pixAmountCents };
}
