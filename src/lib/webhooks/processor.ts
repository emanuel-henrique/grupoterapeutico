import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db/types";
import { paymentLegs, webhookEvents } from "@/db/schema";
import {
  extractOrderAmountCents,
  extractPrimaryPayment,
  mapMpStatusToLegStatus,
  type MercadoPagoClient,
} from "@/lib/mercadopago/client";
import {
  parseMercadoPagoSignatureHeader,
  verifyMercadoPagoSignature,
} from "@/lib/mercadopago/signature";
import { reconcileOrderState } from "@/lib/checkout/reconcile";
import type { EmailSender } from "@/lib/email/resend";

export interface WebhookInput {
  xSignature: string | null;
  xRequestId: string | null;
  queryDataId: string | null;
  queryTopic: string | null;
  body: Record<string, unknown> | null;
  webhookSecret: string | undefined;
  now?: Date;
}

export interface WebhookProcessResult {
  httpStatus: number;
  outcome:
    | "invalid_signature"
    | "ignored_missing_id"
    | "duplicate"
    | "leg_not_found"
    | "amount_mismatch"
    | "processed";
  orderStatus?: string;
  accessEmailSent?: boolean;
  message?: string;
}

function resolveResourceId(input: WebhookInput): string | null {
  if (input.queryDataId?.trim()) return input.queryDataId.trim();
  const data = input.body?.data;
  if (data && typeof data === "object" && "id" in data) {
    const id = (data as { id?: unknown }).id;
    if (typeof id === "string" || typeof id === "number") {
      return String(id).trim();
    }
  }
  return null;
}

function resolveTopic(input: WebhookInput): string {
  if (input.queryTopic?.trim()) return input.queryTopic.trim().toLowerCase();
  const type = input.body?.type;
  if (typeof type === "string" && type.trim()) return type.trim().toLowerCase();
  const topic = input.body?.topic;
  if (typeof topic === "string" && topic.trim()) return topic.trim().toLowerCase();
  return "order";
}

function resolveAction(body: Record<string, unknown> | null): string | null {
  return typeof body?.action === "string" ? body.action.trim() : null;
}

function resolveNotificationId(body: Record<string, unknown> | null): string | null {
  if (typeof body?.id === "string" || typeof body?.id === "number") {
    return String(body.id).trim();
  }
  return null;
}

/**
 * Processa notificações de webhook do Mercado Pago com:
 * 1. Verificação criptográfica obrigatória de `x-signature`
 * 2. Idempotência garantida em banco (`webhook_events.event_key` único)
 * 3. Nova consulta autoritativa na API do Mercado Pago (nunca confia no status/valor do body)
 * 4. Conferência do valor retornado em centavos inteiros contra a perna local
 */
export async function processMercadoPagoWebhook(params: {
  db: AppDatabase;
  mpClient: MercadoPagoClient;
  emailSender?: EmailSender;
  input: WebhookInput;
}): Promise<WebhookProcessResult> {
  const { db, mpClient, emailSender, input } = params;
  const now = input.now ?? new Date();

  const dataId = resolveResourceId(input);
  const topic = resolveTopic(input);
  const action = resolveAction(input.body);
  const notificationId = resolveNotificationId(input.body);
  const { ts } = parseMercadoPagoSignatureHeader(input.xSignature);

  // 1. Assinatura x-signature obrigatória
  const sig = verifyMercadoPagoSignature({
    xSignature: input.xSignature,
    xRequestId: input.xRequestId,
    dataId: input.queryDataId ?? dataId,
    secret: input.webhookSecret,
  });

  if (!sig.valid) {
    return {
      httpStatus: 401,
      outcome: "invalid_signature",
      message: `Assinatura inválida: ${sig.reason ?? "desconhecida"}.`,
    };
  }

  if (!dataId) {
    return {
      httpStatus: 200,
      outcome: "ignored_missing_id",
      message: "Notificação sem ID de recurso ignorada.",
    };
  }

  // 2. Chave de idempotência determinística para ignorar reenvios da mesma notificação.
  const eventKey = notificationId
    ? `mp:${topic}:${notificationId}:${action ?? ""}`
    : input.xRequestId
      ? `mp:${topic}:${dataId}:${input.xRequestId}`
      : `mp:${topic}:${dataId}:${action ?? ""}:${ts ?? ""}`;

  const existing = await db
    .select({ id: webhookEvents.id })
    .from(webhookEvents)
    .where(eq(webhookEvents.eventKey, eventKey))
    .limit(1);

  if (existing.length > 0) {
    return {
      httpStatus: 200,
      outcome: "duplicate",
      message: "Notificação duplicada ignorada.",
    };
  }

  // Reserva atomicamente a chave de idempotência para evitar corrida entre dois webhooks simultâneos.
  const [insertedEvent] = await db
    .insert(webhookEvents)
    .values({
      eventKey,
      notificationId,
      resourceId: dataId,
      topic,
      action,
      requestId: input.xRequestId,
      signatureTs: ts,
      outcome: "processing",
      processedAt: now,
    })
    .onConflictDoNothing({ target: webhookEvents.eventKey })
    .returning();

  if (!insertedEvent) {
    return {
      httpStatus: 200,
      outcome: "duplicate",
      message: "Notificação duplicada ignorada.",
    };
  }

  // 3. Reconsulta autoritativa na API do Mercado Pago.
  const mpOrder = await mpClient.getOrder(dataId);
  const primaryPayment = extractPrimaryPayment(mpOrder);

  const [leg] = await db
    .select()
    .from(paymentLegs)
    .where(eq(paymentLegs.mpOrderId, mpOrder.id))
    .limit(1);

  if (!leg) {
    await db
      .update(webhookEvents)
      .set({ outcome: "leg_not_found" })
      .where(eq(webhookEvents.id, insertedEvent.id));
    return {
      httpStatus: 200,
      outcome: "leg_not_found",
      message: "Perna de pagamento correspondente não encontrada.",
    };
  }

  // 4. Confere o valor retornado pela API contra o valor cobrado localmente.
  const apiAmountCents = extractOrderAmountCents(mpOrder);
  if (apiAmountCents !== leg.chargedAmountCents) {
    await db
      .update(webhookEvents)
      .set({ outcome: "amount_mismatch" })
      .where(eq(webhookEvents.id, insertedEvent.id));
    console.error(
      `[webhook] divergência de valor na perna ${leg.id}: esperado=${leg.chargedAmountCents} api=${apiAmountCents}`,
    );
    return {
      httpStatus: 200,
      outcome: "amount_mismatch",
      message: "Divergência de valor detectada; pedido não foi liberado.",
    };
  }

  const nextLegStatus = mapMpStatusToLegStatus(
    mpOrder.status,
    primaryPayment?.status,
    primaryPayment?.status_detail ?? mpOrder.status_detail,
  );

  await db
    .update(paymentLegs)
    .set({
      mpPaymentId: primaryPayment?.id ?? leg.mpPaymentId,
      status: nextLegStatus,
      statusDetail:
        primaryPayment?.status_detail ?? mpOrder.status_detail ?? leg.statusDetail,
      paidAt:
        nextLegStatus === "approved" ? leg.paidAt ?? now : leg.paidAt,
      refundedAt:
        nextLegStatus === "refunded" ? leg.refundedAt ?? now : leg.refundedAt,
      cancelledAt:
        nextLegStatus === "cancelled" ? leg.cancelledAt ?? now : leg.cancelledAt,
      updatedAt: now,
    })
    .where(eq(paymentLegs.id, leg.id));

  const reconciled = await reconcileOrderState({
    db,
    orderId: leg.orderId,
    mpClient,
    emailSender,
    now,
  });

  await db
    .update(webhookEvents)
    .set({ outcome: `processed:${reconciled.orderStatus}` })
    .where(eq(webhookEvents.id, insertedEvent.id));

  return {
    httpStatus: 200,
    outcome: "processed",
    orderStatus: reconciled.orderStatus,
    accessEmailSent: reconciled.accessEmailSent,
  };
}
