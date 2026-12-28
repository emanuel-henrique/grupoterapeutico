import { apiAmountToCents, centsToApiAmount } from "@/lib/money";

export type NormalizedLegStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "cancelled"
  | "refunded";

export interface MpOrderPayment {
  id: string;
  amount: string;
  status: string;
  status_detail?: string;
  date_of_expiration?: string;
  payment_method?: {
    id?: string;
    type?: string;
    installments?: number;
    qr_code?: string;
    qr_code_base64?: string;
    ticket_url?: string;
    barcode_content?: string;
    digitable_line?: string;
  };
}

export interface MpOrderResponse {
  id: string;
  external_reference?: string;
  status: string;
  status_detail?: string;
  total_amount: string;
  total_paid_amount?: string;
  transactions?: {
    payments?: MpOrderPayment[];
  };
}

export interface MpInstallmentCost {
  installments: number;
  installment_amount: number;
  total_amount: number;
  recommended_message: string;
  installment_rate: number;
}

export interface MpInstallmentGroup {
  payment_method_id: string;
  payment_type_id: string;
  issuer?: {
    id: string;
    name: string;
  };
  payer_costs: MpInstallmentCost[];
}

export interface MpPaymentMethodInfo {
  id: string;
  name: string;
  payment_type_id: string;
  status: string;
}

export interface CreateMpOrderInput {
  externalReference: string;
  description: string;
  totalAmountCents: number;
  notificationUrl?: string;
  payer: {
    email: string;
    firstName: string;
    lastName: string;
    documentType: "cpf" | "cnpj";
    documentNumber: string;
    phoneDigits: string;
    address?: {
      zipCode: string;
      streetName: string;
      streetNumber: string;
      complement?: string;
      neighborhood: string;
      city: string;
      federalUnit: string;
    } | null;
  };
  payment:
    | {
        method: "card";
        paymentMethodId: string;
        token: string;
        installments: number;
        issuerId?: string | null;
      }
    | {
        method: "pix";
        paymentMethodId?: string;
        expirationMinutes: number;
      }
    | {
        method: "boleto";
        paymentMethodId: string;
        expirationDays: number;
      };
}

export interface MercadoPagoClient {
  createOrder(
    input: CreateMpOrderInput,
    idempotencyKey: string,
  ): Promise<MpOrderResponse>;
  getOrder(mpOrderId: string): Promise<MpOrderResponse>;
  cancelOrder(
    mpOrderId: string,
    idempotencyKey: string,
  ): Promise<MpOrderResponse>;
  refundOrder(
    mpOrderId: string,
    idempotencyKey: string,
  ): Promise<MpOrderResponse>;
  getInstallments(params: {
    amountCents: number;
    bin?: string;
    paymentMethodId?: string;
    issuerId?: string | null;
  }): Promise<MpInstallmentGroup[]>;
  getPaymentMethods(): Promise<MpPaymentMethodInfo[]>;
}

export class MercadoPagoApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "MercadoPagoApiError";
    this.status = status;
    this.body = body;
  }
}

export function isMercadoPagoConfigured(): boolean {
  return Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN?.trim());
}

/**
 * Converte status da Orders API v1 (ou legacy payment) para o status interno normalizado.
 */
export function mapMpStatusToLegStatus(
  orderStatus?: string,
  paymentStatus?: string,
  statusDetail?: string,
): NormalizedLegStatus {
  const s = (paymentStatus || orderStatus || "").toLowerCase();
  const detail = (statusDetail || "").toLowerCase();

  if (s === "refunded" || s === "charged_back" || detail === "refunded") {
    return "refunded";
  }
  if (s === "canceled" || s === "cancelled") {
    return "cancelled";
  }
  if (s === "expired" || detail === "expired") {
    return "expired";
  }
  if (
    s === "failed" ||
    s === "rejected" ||
    detail.startsWith("cc_rejected") ||
    detail === "rejected"
  ) {
    return "rejected";
  }
  if (s === "approved" || s === "processed") {
    if (detail === "expired") return "expired";
    if (detail.includes("reject") || detail.includes("fail")) return "rejected";
    if (detail.includes("cancel")) return "cancelled";
    if (detail.includes("refund")) return "refunded";
    return "approved";
  }

  return "pending";
}

export function extractPrimaryPayment(
  order: MpOrderResponse,
): MpOrderPayment | null {
  return order.transactions?.payments?.[0] ?? null;
}

export function extractOrderAmountCents(order: MpOrderResponse): number {
  const payment = extractPrimaryPayment(order);
  const raw = payment?.amount ?? order.total_amount;
  return apiAmountToCents(raw);
}

export function createMercadoPagoClient(options?: {
  accessToken?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}): MercadoPagoClient {
  const baseUrl = (options?.baseUrl ?? "https://api.mercadopago.com").replace(
    /\/+$/,
    "",
  );
  const fetchImpl = options?.fetchImpl ?? fetch;

  function getToken(): string {
    const token = options?.accessToken ?? process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!token?.trim()) {
      throw new Error(
        "MERCADOPAGO_ACCESS_TOKEN não configurado no ambiente.",
      );
    }
    return token.trim();
  }

  async function request<T>(
    path: string,
    init: RequestInit & { idempotencyKey?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${getToken()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    if (init.idempotencyKey) {
      headers["X-Idempotency-Key"] = init.idempotencyKey;
    }

    const res = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...headers,
        ...(init.headers as Record<string, string> | undefined),
      },
      cache: "no-store",
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!res.ok) {
      const message =
        typeof parsed === "object" &&
        parsed !== null &&
        "message" in parsed &&
        typeof (parsed as { message: unknown }).message === "string"
          ? (parsed as { message: string }).message
          : `Mercado Pago respondeu HTTP ${res.status}.`;
      throw new MercadoPagoApiError(message, res.status, parsed);
    }

    return parsed as T;
  }

  return {
    async createOrder(input, idempotencyKey) {
      const amountStr = centsToApiAmount(input.totalAmountCents);
      const areaCode = input.payer.phoneDigits.slice(0, 2);
      const phoneNumber = input.payer.phoneDigits.slice(2);

      let paymentPayload: Record<string, unknown>;
      if (input.payment.method === "card") {
        paymentPayload = {
          amount: amountStr,
          payment_method: {
            id: input.payment.paymentMethodId,
            type: "credit_card",
            token: input.payment.token,
            installments: input.payment.installments,
            ...(input.payment.issuerId
              ? { issuer_id: input.payment.issuerId }
              : {}),
          },
        };
      } else if (input.payment.method === "pix") {
        paymentPayload = {
          amount: amountStr,
          expiration_time: `PT${input.payment.expirationMinutes}M`,
          payment_method: {
            id: input.payment.paymentMethodId || "pix",
            type: "bank_transfer",
          },
        };
      } else {
        paymentPayload = {
          amount: amountStr,
          expiration_time: `P${input.payment.expirationDays}D`,
          payment_method: {
            id: input.payment.paymentMethodId,
            type: "ticket",
          },
        };
      }

      const payerPayload: Record<string, unknown> = {
        email: input.payer.email,
        first_name: input.payer.firstName,
        last_name: input.payer.lastName,
        identification: {
          type: input.payer.documentType.toUpperCase(),
          number: input.payer.documentNumber,
        },
        ...(areaCode && phoneNumber
          ? { phone: { area_code: areaCode, number: phoneNumber } }
          : {}),
        ...(input.payer.address
          ? {
              address: {
                zip_code: input.payer.address.zipCode,
                street_name: input.payer.address.streetName,
                street_number: input.payer.address.streetNumber,
                neighborhood: input.payer.address.neighborhood,
                city: input.payer.address.city,
                // A Orders API usa `state` (UF com 2 letras), não `federal_unit`.
                state: input.payer.address.federalUnit,
                ...(input.payer.address.complement
                  ? { complement: input.payer.address.complement }
                  : {}),
              },
            }
          : {}),
      };

      const body: Record<string, unknown> = {
        type: "online",
        processing_mode: "automatic",
        external_reference: input.externalReference,
        description: input.description,
        total_amount: amountStr,
        payer: payerPayload,
        transactions: {
          payments: [paymentPayload],
        },
        // Na Orders API o webhook é configurado no painel do Mercado Pago
        // (Suas integrações > Webhooks > evento "Order"), não no corpo da order.
      };

      return request<MpOrderResponse>("/v1/orders", {
        method: "POST",
        body: JSON.stringify(body),
        idempotencyKey,
      });
    },

    async getOrder(mpOrderId) {
      return request<MpOrderResponse>(
        `/v1/orders/${encodeURIComponent(mpOrderId)}`,
        { method: "GET" },
      );
    },

    async cancelOrder(mpOrderId, idempotencyKey) {
      return request<MpOrderResponse>(
        `/v1/orders/${encodeURIComponent(mpOrderId)}/cancel`,
        { method: "POST", idempotencyKey },
      );
    },

    async refundOrder(mpOrderId, idempotencyKey) {
      return request<MpOrderResponse>(
        `/v1/orders/${encodeURIComponent(mpOrderId)}/refund`,
        // Reembolso total: a documentação da Orders API pede um objeto JSON vazio.
        { method: "POST", body: "{}", idempotencyKey },
      );
    },

    async getInstallments({ amountCents, bin, paymentMethodId, issuerId }) {
      const params = new URLSearchParams({
        amount: centsToApiAmount(amountCents),
      });
      if (bin) params.set("bin", bin);
      if (paymentMethodId) params.set("payment_method_id", paymentMethodId);
      if (issuerId) params.set("issuer_id", issuerId);

      return request<MpInstallmentGroup[]>(
        `/v1/payment_methods/installments?${params.toString()}`,
        { method: "GET" },
      );
    },

    async getPaymentMethods() {
      return request<MpPaymentMethodInfo[]>("/v1/payment_methods", {
        method: "GET",
      });
    },
  };
}
