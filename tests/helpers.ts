import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import { SCHEMA_DDL } from "@/db/ddl";
import { seedSampleBatches } from "@/db/seed";
import type { AppDatabase } from "@/db/types";
import type {
  CreateMpOrderInput,
  MercadoPagoClient,
  MpInstallmentGroup,
  MpOrderResponse,
} from "@/lib/mercadopago/client";
import type { EmailSender } from "@/lib/email/resend";

export const VALID_CPF = "52998224725";
export const VALID_CNPJ = "11222333000181";

export const VALID_ADDRESS = {
  zipCode: "01310100",
  streetName: "Avenida Paulista",
  streetNumber: "1578",
  complement: "Conj. 10",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  federalUnit: "SP",
};

export function baseBuyerPayload(batchId: string) {
  return {
    batchId,
    buyerName: "Maria Silva",
    buyerEmail: "maria@exemplo.com.br",
    buyerEmailConfirm: "maria@exemplo.com.br",
    buyerDocument: VALID_CPF,
    buyerPhone: "(11) 98765-4321",
    acceptedTerms: true as const,
    acceptedPrivacy: true as const,
  };
}

export async function createTestDb(): Promise<{
  pg: PGlite;
  db: AppDatabase;
  batch1Id: string;
  batch2Id: string;
}> {
  const pg = new PGlite();
  await pg.exec(SCHEMA_DDL);
  const db = drizzle(pg, { schema }) as unknown as AppDatabase;
  await seedSampleBatches(db);

  const rows = await db.select().from(schema.batches);
  const batch1 = rows.find((r) => r.slug === "lote-exemplo-1")!;
  const batch2 = rows.find((r) => r.slug === "lote-exemplo-2")!;

  return {
    pg,
    db,
    batch1Id: batch1.id,
    batch2Id: batch2.id,
  };
}

export interface MockMpRecorder {
  client: MercadoPagoClient;
  createdOrders: Array<{ input: CreateMpOrderInput; idempotencyKey: string }>;
  cancelledIds: string[];
  refundedIds: string[];
  ordersById: Map<string, MpOrderResponse>;
}

export function createMockMpClient(options?: {
  onCreateOrder?: (
    input: CreateMpOrderInput,
    seq: number,
  ) => MpOrderResponse | Promise<MpOrderResponse>;
  installments?: MpInstallmentGroup[];
}): MockMpRecorder {
  const createdOrders: Array<{
    input: CreateMpOrderInput;
    idempotencyKey: string;
  }> = [];
  const cancelledIds: string[] = [];
  const refundedIds: string[] = [];
  const ordersById = new Map<string, MpOrderResponse>();
  let seq = 0;

  const client: MercadoPagoClient = {
    async createOrder(input, idempotencyKey) {
      seq += 1;
      createdOrders.push({ input, idempotencyKey });
      const amount = (input.totalAmountCents / 100).toFixed(2);
      const defaultResponse: MpOrderResponse = options?.onCreateOrder
        ? await options.onCreateOrder(input, seq)
        : {
            id: `ORD-${seq}`,
            external_reference: input.externalReference,
            status: input.payment.method === "card" ? "processed" : "action_required",
            status_detail:
              input.payment.method === "card" ? "accredited" : "waiting_transfer",
            total_amount: amount,
            transactions: {
              payments: [
                {
                  id: `PAY-${seq}`,
                  amount,
                  status:
                    input.payment.method === "card" ? "processed" : "pending",
                  status_detail:
                    input.payment.method === "card"
                      ? "accredited"
                      : "waiting_transfer",
                  date_of_expiration:
                    input.payment.method === "pix"
                      ? new Date(Date.now() + 30 * 60_000).toISOString()
                      : input.payment.method === "boleto"
                        ? new Date(Date.now() + 3 * 86_400_000).toISOString()
                        : undefined,
                  payment_method:
                    input.payment.method === "pix"
                      ? {
                          id: "pix",
                          type: "bank_transfer",
                          qr_code: `000201PIX-CODE-${seq}`,
                          qr_code_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
                        }
                      : input.payment.method === "boleto"
                        ? {
                            id: input.payment.paymentMethodId,
                            type: "ticket",
                            ticket_url: `https://www.mercadopago.com.br/payments/${seq}/ticket`,
                            digitable_line: "23793.38128 60000.000003 00000.000400 1 99990000019700",
                          }
                        : {
                            id: input.payment.paymentMethodId,
                            type: "credit_card",
                            installments: input.payment.installments,
                          },
                },
              ],
            },
          };

      ordersById.set(defaultResponse.id, defaultResponse);
      return defaultResponse;
    },

    async getOrder(mpOrderId) {
      const found = ordersById.get(mpOrderId);
      if (!found) {
        throw new Error(`Mock MP order not found: ${mpOrderId}`);
      }
      return found;
    },

    async cancelOrder(mpOrderId) {
      cancelledIds.push(mpOrderId);
      const current = ordersById.get(mpOrderId);
      const updated: MpOrderResponse = {
        ...(current ?? { id: mpOrderId, total_amount: "0.00" }),
        status: "canceled",
        status_detail: "canceled",
        transactions: {
          payments: [
            {
              id: current?.transactions?.payments?.[0]?.id ?? `PAY-${mpOrderId}`,
              amount: current?.total_amount ?? "0.00",
              status: "canceled",
              status_detail: "canceled",
            },
          ],
        },
      };
      ordersById.set(mpOrderId, updated);
      return updated;
    },

    async refundOrder(mpOrderId) {
      refundedIds.push(mpOrderId);
      const current = ordersById.get(mpOrderId);
      const updated: MpOrderResponse = {
        ...(current ?? { id: mpOrderId, total_amount: "0.00" }),
        status: "refunded",
        status_detail: "refunded",
        transactions: {
          payments: [
            {
              id: current?.transactions?.payments?.[0]?.id ?? `PAY-${mpOrderId}`,
              amount: current?.total_amount ?? "0.00",
              status: "refunded",
              status_detail: "refunded",
            },
          ],
        },
      };
      ordersById.set(mpOrderId, updated);
      return updated;
    },

    async getInstallments({ amountCents, paymentMethodId }) {
      if (options?.installments) return options.installments;
      const base = amountCents / 100;
      return [
        {
          payment_method_id: paymentMethodId || "visa",
          payment_type_id: "credit_card",
          issuer: { id: "25", name: "Issuer Test" },
          payer_costs: [1, 2, 3, 6].map((n) => {
            const total = n === 1 ? base : Number((base * (1 + n * 0.02)).toFixed(2));
            return {
              installments: n,
              installment_amount: Number((total / n).toFixed(2)),
              total_amount: total,
              recommended_message: `${n}x`,
              installment_rate: n === 1 ? 0 : n * 2,
            };
          }),
        },
      ];
    },

    async getPaymentMethods() {
      return [
        { id: "pix", name: "Pix", payment_type_id: "bank_transfer", status: "active" },
        { id: "boleto", name: "Boleto", payment_type_id: "ticket", status: "active" },
        { id: "visa", name: "Visa", payment_type_id: "credit_card", status: "active" },
      ];
    },
  };

  return { client, createdOrders, cancelledIds, refundedIds, ordersById };
}

export function createMockEmailSender() {
  const sent: Array<{
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }> = [];

  const sender: EmailSender = {
    async send(params) {
      sent.push(params);
      return { id: `email-${sent.length}` };
    },
  };

  return { sender, sent };
}
