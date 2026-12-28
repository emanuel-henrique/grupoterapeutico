import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { groupConfig } from "@/config/group";
import type { AppDatabase } from "@/db/types";
import { paymentLegs, reservations } from "@/db/schema";
import { splitFullName } from "@/lib/documents";
import { apiAmountToCents } from "@/lib/money";
import {
  extractPrimaryPayment,
  mapMpStatusToLegStatus,
  type MercadoPagoClient,
  type MpOrderResponse,
} from "@/lib/mercadopago/client";
import {
  BatchNotFoundError,
  SoldOutError,
  createOrderWithReservation,
  listActiveBatchesWithAvailability,
} from "@/lib/reservations";
import {
  validateCheckoutPayload,
  validateSplitMatchesBatchPrice,
} from "@/lib/validation";
import { reconcileOrderState } from "@/lib/checkout/reconcile";
import { signOrderStatusToken } from "@/lib/order-token";
import type { EmailSender } from "@/lib/email/resend";

export class CheckoutValidationError extends Error {
  fieldErrors: Record<string, string>;
  status: number;

  constructor(
    message: string,
    fieldErrors: Record<string, string> = {},
    status = 400,
  ) {
    super(message);
    this.name = "CheckoutValidationError";
    this.fieldErrors = fieldErrors;
    this.status = status;
  }
}

export interface VerifiedCardCharge {
  chargedAmountCents: number;
  installments: number;
  paymentMethodId: string;
  issuerId?: string | null;
}

/**
 * Consulta a API do Mercado Pago para validar que o número de parcelas solicitado
 * existe e obter o valor total oficial (com ou sem juros).
 */
export async function verifyCardInstallmentsWithApi(params: {
  mpClient: MercadoPagoClient;
  amountCents: number;
  paymentMethodId: string;
  installments: number;
  issuerId?: string | null;
}): Promise<VerifiedCardCharge> {
  const { mpClient, amountCents, paymentMethodId, installments, issuerId } =
    params;

  if (
    !Number.isInteger(installments) ||
    installments < 1 ||
    installments > groupConfig.payments.maxInstallments
  ) {
    throw new CheckoutValidationError(
      `Número de parcelas inválido. Máximo permitido: ${groupConfig.payments.maxInstallments}.`,
      { "card.installments": "Parcelamento fora do limite permitido." },
    );
  }

  const groups = await mpClient.getInstallments({
    amountCents,
    paymentMethodId,
    issuerId,
  });

  const matchedGroup =
    groups.find((g) => g.payment_method_id === paymentMethodId) ?? groups[0];
  const matchedCost = matchedGroup?.payer_costs.find(
    (c) => c.installments === installments,
  );

  if (!matchedCost) {
    throw new CheckoutValidationError(
      `O parcelamento em ${installments}x não está disponível para este cartão.`,
      { "card.installments": "Parcelamento indisponível." },
    );
  }

  const apiTotalCents = apiAmountToCents(matchedCost.total_amount);

  // Quando a responsável absorve juros ou em 1x, o valor cobrado não deve ser menor que o valor do lote/parte.
  if (apiTotalCents < amountCents) {
    throw new CheckoutValidationError(
      "Valor de parcelamento retornado pela API é inferior ao preço do lote.",
    );
  }

  const chargedAmountCents =
    groupConfig.payments.interestPayer === "seller"
      ? amountCents
      : apiTotalCents;

  return {
    chargedAmountCents,
    installments,
    paymentMethodId,
    issuerId: issuerId ?? matchedGroup?.issuer?.id ?? null,
  };
}

function generateExternalReference(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `RSER-${stamp}-${rand}`;
}

export interface SafeLegResponse {
  id: string;
  method: "card" | "pix" | "boleto";
  amountCents: number;
  chargedAmountCents: number;
  installments: number;
  status: string;
  statusDetail: string | null;
  pixQrCode: string | null;
  pixQrCodeBase64: string | null;
  boletoUrl: string | null;
  boletoBarcode: string | null;
  expiresAt: string | null;
}

export interface CheckoutExecutionResult {
  orderId: string;
  externalReference: string;
  statusToken: string;
  paymentMode: "card" | "pix" | "boleto" | "card_pix";
  status: string;
  expectedTotalCents: number;
  chargedTotalCents: number;
  reservationStatus: string;
  reservationExpiresAt: string;
  legs: SafeLegResponse[];
}

function buildPixExpirationDate(now: Date): Date {
  return new Date(
    now.getTime() + groupConfig.payments.pixExpirationMinutes * 60_000,
  );
}

function buildBoletoExpirationDate(now: Date): Date {
  const d = new Date(
    now.getTime() + groupConfig.payments.boletoExpirationDays * 86_400_000,
  );
  // Estende até o final do dia de vencimento (23:59:59 UTC-3 => 02:59:59Z do dia seguinte)
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

/** A vaga do boleto fica reservada além do vencimento, pelo prazo de compensação bancária. */
function boletoReservationDeadline(dueDate: Date): Date {
  return new Date(
    dueDate.getTime() +
      groupConfig.payments.boletoCompensationDays * 86_400_000,
  );
}

function extractExpirationFromMp(
  mpOrder: MpOrderResponse,
  fallback: Date,
): Date {
  const payment = extractPrimaryPayment(mpOrder);
  if (payment?.date_of_expiration) {
    const parsed = new Date(payment.date_of_expiration);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback;
}

export async function executeCheckout(params: {
  db: AppDatabase;
  mpClient: MercadoPagoClient;
  rawBody: unknown;
  emailSender?: EmailSender;
  notificationUrl?: string;
  now?: Date;
}): Promise<CheckoutExecutionResult> {
  const now = params.now ?? new Date();
  const { db, mpClient } = params;

  const validation = validateCheckoutPayload(params.rawBody, {
    requireCardToken: true,
  });
  if (!validation.ok) {
    throw new CheckoutValidationError(validation.error, validation.fieldErrors);
  }

  const input = validation.data;
  const activeBatches = await listActiveBatchesWithAvailability(db, now);
  const batch = activeBatches.find((b) => b.id === input.batchId);
  if (!batch) {
    throw new BatchNotFoundError();
  }
  if (batch.availableSpots <= 0) {
    throw new SoldOutError();
  }

  const pixExpiresAt = buildPixExpirationDate(now);
  const boletoExpiresAt = buildBoletoExpirationDate(now);
  const cardReservationExpiresAt = new Date(
    now.getTime() + groupConfig.payments.cardProcessingReservationMinutes * 60_000,
  );

  // Calcula os valores oficiais no servidor (nunca confia no total enviado pelo cliente).
  let cardCharge: VerifiedCardCharge | null = null;
  let cardAmountCents = 0;
  let pixAmountCents = 0;
  let reservationExpiresAt = cardReservationExpiresAt;

  const legsToInsert: Array<{
    method: "card" | "pix" | "boleto";
    amountCents: number;
    chargedAmountCents: number;
    installments: number;
    cardBrand?: string | null;
    cardIssuerId?: string | null;
    mpPaymentMethodId?: string | null;
    idempotencyKey: string;
    expiresAt: Date | null;
  }> = [];

  if (input.paymentMode === "card") {
    cardAmountCents = batch.priceCents;
    cardCharge = await verifyCardInstallmentsWithApi({
      mpClient,
      amountCents: cardAmountCents,
      paymentMethodId: input.card!.paymentMethodId,
      installments: input.card!.installments,
      issuerId: input.card!.issuerId,
    });
    reservationExpiresAt = cardReservationExpiresAt;
    legsToInsert.push({
      method: "card",
      amountCents: cardAmountCents,
      chargedAmountCents: cardCharge.chargedAmountCents,
      installments: cardCharge.installments,
      cardBrand: cardCharge.paymentMethodId,
      cardIssuerId: cardCharge.issuerId ?? null,
      mpPaymentMethodId: cardCharge.paymentMethodId,
      idempotencyKey: crypto.randomUUID(),
      expiresAt: cardReservationExpiresAt,
    });
  } else if (input.paymentMode === "pix") {
    pixAmountCents = batch.priceCents;
    reservationExpiresAt = pixExpiresAt;
    legsToInsert.push({
      method: "pix",
      amountCents: pixAmountCents,
      chargedAmountCents: pixAmountCents,
      installments: 1,
      mpPaymentMethodId: "pix",
      idempotencyKey: crypto.randomUUID(),
      expiresAt: pixExpiresAt,
    });
  } else if (input.paymentMode === "boleto") {
    reservationExpiresAt = boletoReservationDeadline(boletoExpiresAt);
    legsToInsert.push({
      method: "boleto",
      amountCents: batch.priceCents,
      chargedAmountCents: batch.priceCents,
      installments: 1,
      mpPaymentMethodId: groupConfig.payments.defaultBoletoMethodId,
      idempotencyKey: crypto.randomUUID(),
      expiresAt: boletoExpiresAt,
    });
  } else {
    const splitCheck = validateSplitMatchesBatchPrice(
      batch.priceCents,
      input.cardAmountCents,
      input.pixAmountCents,
    );
    if (!splitCheck.ok) {
      throw new CheckoutValidationError(splitCheck.error, {
        cardAmountCents: splitCheck.error,
      });
    }
    cardAmountCents = splitCheck.cardAmountCents;
    pixAmountCents = splitCheck.pixAmountCents;

    cardCharge = await verifyCardInstallmentsWithApi({
      mpClient,
      amountCents: cardAmountCents,
      paymentMethodId: input.card!.paymentMethodId,
      installments: input.card!.installments,
      issuerId: input.card!.issuerId,
    });

    // No Cartão + Pix, a reserva acompanha o prazo do Pix.
    reservationExpiresAt = pixExpiresAt;
    legsToInsert.push(
      {
        method: "card",
        amountCents: cardAmountCents,
        chargedAmountCents: cardCharge.chargedAmountCents,
        installments: cardCharge.installments,
        cardBrand: cardCharge.paymentMethodId,
        cardIssuerId: cardCharge.issuerId ?? null,
        mpPaymentMethodId: cardCharge.paymentMethodId,
        idempotencyKey: crypto.randomUUID(),
        expiresAt: pixExpiresAt,
      },
      {
        method: "pix",
        amountCents: pixAmountCents,
        chargedAmountCents: pixAmountCents,
        installments: 1,
        mpPaymentMethodId: "pix",
        idempotencyKey: crypto.randomUUID(),
        expiresAt: pixExpiresAt,
      },
    );
  }

  const externalReference = generateExternalReference();
  const { order, legs } = await createOrderWithReservation(db, {
    batchId: batch.id,
    externalReference,
    buyerName: input.buyerName,
    buyerEmail: input.buyerEmail,
    buyerDocument: input.documentDigits,
    buyerDocumentType: input.documentType,
    buyerPhone: input.buyerPhone,
    addressJson: input.address ?? null,
    paymentMode: input.paymentMode,
    reservationExpiresAt,
    termsAcceptedAt: now,
    privacyAcceptedAt: now,
    legs: legsToInsert,
    now,
  });

  const { firstName, lastName } = splitFullName(input.buyerName);
  const notificationUrl =
    params.notificationUrl ??
    (process.env.MERCADOPAGO_NOTIFICATION_URL?.trim() || undefined);

  let latestReservationExpiresAt = reservationExpiresAt;

  // Cria cada perna no Mercado Pago (Orders API /v1/orders).
  for (const leg of legs) {
    try {
      const mpOrder = await mpClient.createOrder(
        {
          externalReference: `${order.externalReference}-${leg.method.toUpperCase()}`,
          description: `${groupConfig.name} — ${batch.name}`,
          totalAmountCents: leg.chargedAmountCents,
          notificationUrl,
          payer: {
            email: input.buyerEmail,
            firstName,
            lastName,
            documentType: input.documentType,
            documentNumber: input.documentDigits,
            phoneDigits: input.buyerPhone,
            address: leg.method === "boleto" ? input.address ?? null : null,
          },
          payment:
            leg.method === "card"
              ? {
                  method: "card",
                  paymentMethodId: cardCharge!.paymentMethodId,
                  token: input.card!.token,
                  installments: cardCharge!.installments,
                  issuerId: cardCharge!.issuerId,
                }
              : leg.method === "pix"
                ? {
                    method: "pix",
                    paymentMethodId: "pix",
                    expirationMinutes: groupConfig.payments.pixExpirationMinutes,
                  }
                : {
                    method: "boleto",
                    paymentMethodId: groupConfig.payments.defaultBoletoMethodId,
                    expirationDays: groupConfig.payments.boletoExpirationDays,
                  },
        },
        leg.idempotencyKey,
      );

      const primaryPayment = extractPrimaryPayment(mpOrder);
      const normalizedStatus = mapMpStatusToLegStatus(
        mpOrder.status,
        primaryPayment?.status,
        primaryPayment?.status_detail ?? mpOrder.status_detail,
      );

      const legExpiresAt =
        leg.method === "pix"
          ? extractExpirationFromMp(mpOrder, pixExpiresAt)
          : leg.method === "boleto"
            ? extractExpirationFromMp(mpOrder, boletoExpiresAt)
            : leg.expiresAt;

      if (
        (leg.method === "pix" || leg.method === "boleto") &&
        legExpiresAt
      ) {
        const reservationDeadline =
          leg.method === "boleto"
            ? boletoReservationDeadline(legExpiresAt)
            : legExpiresAt;
        latestReservationExpiresAt = reservationDeadline;
        await db
          .update(reservations)
          .set({ expiresAt: reservationDeadline, updatedAt: now })
          .where(eq(reservations.orderId, order.id));
      }

      await db
        .update(paymentLegs)
        .set({
          mpOrderId: mpOrder.id,
          mpPaymentId: primaryPayment?.id ?? null,
          mpPaymentMethodId:
            primaryPayment?.payment_method?.id ?? leg.mpPaymentMethodId,
          status: normalizedStatus,
          statusDetail:
            primaryPayment?.status_detail ?? mpOrder.status_detail ?? null,
          pixQrCode: primaryPayment?.payment_method?.qr_code ?? null,
          pixQrCodeBase64:
            primaryPayment?.payment_method?.qr_code_base64 ?? null,
          boletoUrl: primaryPayment?.payment_method?.ticket_url ?? null,
          boletoBarcode:
            primaryPayment?.payment_method?.digitable_line ??
            primaryPayment?.payment_method?.barcode_content ??
            null,
          expiresAt: legExpiresAt,
          paidAt: normalizedStatus === "approved" ? now : null,
          updatedAt: now,
        })
        .where(eq(paymentLegs.id, leg.id));

      // No Cartão + Pix, se o cartão foi recusado na hora, não cria o Pix à toa.
      if (
        input.paymentMode === "card_pix" &&
        leg.method === "card" &&
        ["rejected", "expired", "cancelled"].includes(normalizedStatus)
      ) {
        break;
      }
    } catch (err) {
      console.error(
        `[checkout] falha ao criar perna ${leg.method} no Mercado Pago:`,
        err,
      );
      await db
        .update(paymentLegs)
        .set({
          status: "rejected",
          statusDetail: "mp_creation_failed",
          updatedAt: now,
        })
        .where(eq(paymentLegs.id, leg.id));
      break;
    }
  }

  const reconciled = await reconcileOrderState({
    db,
    orderId: order.id,
    mpClient,
    emailSender: params.emailSender,
    now,
  });

  const finalLegs = await db
    .select()
    .from(paymentLegs)
    .where(eq(paymentLegs.orderId, order.id));

  return {
    orderId: order.id,
    externalReference: order.externalReference,
    statusToken: signOrderStatusToken(order.id),
    paymentMode: order.paymentMode,
    status: reconciled.orderStatus,
    expectedTotalCents: order.expectedTotalCents,
    chargedTotalCents: order.chargedTotalCents,
    reservationStatus: reconciled.reservationStatus,
    reservationExpiresAt: latestReservationExpiresAt.toISOString(),
    legs: finalLegs.map((l) => ({
      id: l.id,
      method: l.method,
      amountCents: l.amountCents,
      chargedAmountCents: l.chargedAmountCents,
      installments: l.installments,
      status: l.status,
      statusDetail: l.statusDetail,
      pixQrCode: l.pixQrCode,
      pixQrCodeBase64: l.pixQrCodeBase64,
      boletoUrl: l.boletoUrl,
      boletoBarcode: l.boletoBarcode,
      expiresAt: l.expiresAt ? l.expiresAt.toISOString() : null,
    })),
  };
}
