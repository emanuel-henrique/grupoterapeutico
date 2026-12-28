import { and, eq, isNull } from "drizzle-orm";
import { Resend } from "resend";
import {
  getGroupAccessConfig,
  getOwnerConfig,
  groupConfig,
} from "@/config/group";
import type { AppDatabase } from "@/db/types";
import { batches, orders } from "@/db/schema";
import { formatCentsBRL } from "@/lib/money";

export interface EmailSendResult {
  sent: boolean;
  emailId?: string;
  skippedReason?: string;
}

export interface EmailSender {
  send(params: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  }): Promise<{ id: string }>;
}

export function createResendSender(apiKey?: string): EmailSender {
  const key = apiKey ?? process.env.RESEND_API_KEY;
  if (!key?.trim()) {
    throw new Error("RESEND_API_KEY não configurada no ambiente.");
  }
  const resend = new Resend(key.trim());
  return {
    async send(params) {
      const { data, error } = await resend.emails.send({
        from: params.from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
        ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      });
      if (error || !data?.id) {
        throw new Error(error?.message || "Falha ao enviar e-mail via Resend.");
      }
      return { id: data.id };
    },
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildAccessEmailContent(params: {
  buyerName: string;
  batchName: string;
  totalCents: number;
  externalReference: string;
}) {
  const access = getGroupAccessConfig();
  const owner = getOwnerConfig();
  const firstName = params.buyerName.trim().split(/\s+/)[0] || params.buyerName;
  const formattedTotal = formatCentsBRL(params.totalCents);

  const subject = `Sua vaga no ${groupConfig.name} está confirmada!`;

  const text = [
    `Olá, ${firstName}!`,
    ``,
    `Seu pagamento foi confirmado e sua vaga no grupo ${groupConfig.name} está garantida.`,
    ``,
    `Resumo da inscrição:`,
    `- Pedido: ${params.externalReference}`,
    `- Lote: ${params.batchName}`,
    `- Valor: ${formattedTotal}`,
    ``,
    `Link para entrar no grupo:`,
    access.link,
    ``,
    `Instruções:`,
    access.instructions,
    ``,
    `Qualquer dúvida, responda este e-mail ou fale com ${owner.email}.`,
    ``,
    `Com carinho,`,
    owner.name,
  ].join("\n");

  const html = `
<!DOCTYPE html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background:#F5EFE6;font-family:system-ui,-apple-system,sans-serif;color:#2B241E;">
    <div style="max-width:560px;margin:0 auto;background:#FFFDF9;border:1px solid #E2D7C7;border-radius:16px;padding:32px;">
      <p style="margin:0 0 8px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#4E6B5A;font-weight:700;">
        ${escapeHtml(groupConfig.name)}
      </p>
      <h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:28px;font-weight:500;">
        Sua vaga está confirmada!
      </h1>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        Olá, <strong>${escapeHtml(firstName)}</strong>! Seu pagamento foi aprovado e sua participação no grupo <strong>${escapeHtml(groupConfig.name)}</strong> está confirmada.
      </p>
      <div style="background:#F5EFE6;border-radius:12px;padding:16px;margin:20px 0;font-size:14px;line-height:1.7;">
        <div><strong>Pedido:</strong> ${escapeHtml(params.externalReference)}</div>
        <div><strong>Lote:</strong> ${escapeHtml(params.batchName)}</div>
        <div><strong>Valor:</strong> ${escapeHtml(formattedTotal)}</div>
      </div>
      <div style="margin:24px 0;text-align:center;">
        <a href="${escapeHtml(access.link)}" style="display:inline-block;background:#6B4E3D;color:#FFFDF9;text-decoration:none;padding:14px 28px;border-radius:999px;font-weight:600;font-size:15px;">
          Entrar no grupo
        </a>
      </div>
      <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#6E6257;">
        <strong>Instruções:</strong> ${escapeHtml(access.instructions)}
      </p>
      <p style="margin:0 0 16px;font-size:12px;color:#6E6257;word-break:break-all;">
        Caso o botão não funcione, copie e cole este link no navegador:<br />
        ${escapeHtml(access.link)}
      </p>
      <hr style="border:none;border-top:1px solid #E2D7C7;margin:24px 0;" />
      <p style="margin:0;font-size:12px;color:#6E6257;">
        Este link é pessoal e intransferível. Dúvidas: ${escapeHtml(owner.email)}.
      </p>
    </div>
  </body>
</html>`.trim();

  return { subject, html, text, replyTo: owner.email };
}

/**
 * Envia o e-mail de acesso ao grupo SOMENTE se:
 * 1. O pedido estiver com status === 'paid'
 * 2. O e-mail ainda não tiver sido enviado (trava atômica via accessEmailSentAt IS NULL)
 */
export async function sendOrderAccessEmailIfEligible(
  db: AppDatabase,
  orderId: string,
  sender?: EmailSender,
): Promise<EmailSendResult> {
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!order) {
    return { sent: false, skippedReason: "order_not_found" };
  }

  if (order.status !== "paid") {
    return { sent: false, skippedReason: "order_not_paid" };
  }

  if (order.accessEmailSentAt) {
    return { sent: false, skippedReason: "already_sent" };
  }

  if (!sender && !process.env.RESEND_API_KEY?.trim()) {
    return { sent: false, skippedReason: "resend_not_configured" };
  }

  const [batch] = await db
    .select()
    .from(batches)
    .where(eq(batches.id, order.batchId))
    .limit(1);

  // Marca de reserva de envio atômica para impedir disparo duplicado em concorrência.
  const now = new Date();
  const [claimed] = await db
    .update(orders)
    .set({
      accessEmailSentAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.status, "paid"),
        isNull(orders.accessEmailSentAt),
      ),
    )
    .returning();

  if (!claimed) {
    return { sent: false, skippedReason: "already_sent" };
  }

  const from =
    process.env.RESEND_FROM_EMAIL ||
    `${groupConfig.name} <onboarding@resend.dev>`;
  const emailSender = sender ?? createResendSender();
  const content = buildAccessEmailContent({
    buyerName: order.buyerName,
    batchName: batch?.name ?? groupConfig.name,
    totalCents: order.expectedTotalCents,
    externalReference: order.externalReference,
  });

  try {
    const result = await emailSender.send({
      from,
      to: order.buyerEmail,
      subject: content.subject,
      html: content.html,
      text: content.text,
      replyTo: content.replyTo,
    });

    await db
      .update(orders)
      .set({ accessEmailId: result.id, updatedAt: new Date() })
      .where(eq(orders.id, orderId));

    return { sent: true, emailId: result.id };
  } catch (err) {
    // Reverte o carimbo para permitir nova tentativa em caso de falha transitória do provedor.
    await db
      .update(orders)
      .set({ accessEmailSentAt: null, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
    throw err;
  }
}
