"use client";

import { useEffect, useRef, useState } from "react";
import { formatCentsBRL } from "@/lib/money";

export interface CheckoutLegView {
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

export interface CheckoutOrderView {
  orderId: string;
  externalReference: string;
  statusToken: string;
  paymentMode: "card" | "pix" | "boleto" | "card_pix";
  status: string;
  expectedTotalCents: number;
  chargedTotalCents: number;
  reservationStatus: string;
  reservationExpiresAt: string | null;
  accessEmailSent?: boolean;
  legs: CheckoutLegView[];
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: "Aguardando pagamento",
  partial: "Pagamento parcial confirmado",
  paid: "Inscrição confirmada!",
  failed: "Pagamento não aprovado",
  expired: "Prazo expirado",
  cancelled: "Pedido cancelado",
  refunded: "Valor estornado",
};

const LEG_STATUS_LABEL: Record<string, string> = {
  creating: "Iniciando",
  pending: "Aguardando pagamento",
  approved: "Aprovado",
  rejected: "Recusado",
  expired: "Expirado",
  cancelled: "Cancelado",
  refunded: "Estornado",
};

const METHOD_LABEL: Record<string, string> = {
  card: "Cartão",
  pix: "Pix",
  boleto: "Boleto",
};

function formatCountdown(targetIso: string | null, nowMs: number): string | null {
  if (!targetIso) return null;
  const diff = new Date(targetIso).getTime() - nowMs;
  if (diff <= 0) return "Prazo encerrado";
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${String(mins).padStart(2, "0")}m`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function OrderStatusPanel({
  initialOrder,
  onReset,
}: {
  initialOrder: CheckoutOrderView;
  onReset: () => void;
}) {
  const [order, setOrder] = useState<CheckoutOrderView>(initialOrder);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const topRef = useRef<HTMLElement | null>(null);

  // Leva o QR Code / status para a tela ao abrir (no celular o formulário é longo).
  useEffect(() => {
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const isFinal = ["paid", "failed", "expired", "cancelled", "refunded"].includes(
    order.status,
  );

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isFinal) return;
    let active = true;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/checkout/status?orderId=${encodeURIComponent(order.orderId)}&token=${encodeURIComponent(order.statusToken)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = await res.json();
        if (active) {
          setOrder((prev) => ({
            ...prev,
            ...data,
            statusToken: prev.statusToken,
          }));
        }
      } catch {
        // Silencioso: próxima tentativa ocorre no próximo ciclo.
      }
    }, 5000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isFinal, order.orderId, order.statusToken]);

  async function handleCopy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      // Ignora erro de permissão de clipboard
    }
  }

  const pendingPix = order.legs.find(
    (l) => l.method === "pix" && l.status === "pending",
  );
  const pendingBoleto = order.legs.find(
    (l) => l.method === "boleto" && l.status === "pending",
  );
  // Pix: contagem regressiva até expirar. Boleto: mostra a data de vencimento.
  const countdown = pendingPix
    ? formatCountdown(pendingPix.expiresAt ?? order.reservationExpiresAt, nowMs)
    : null;

  const tone =
    order.status === "paid"
      ? "success"
      : order.status === "pending" || order.status === "partial"
        ? "waiting"
        : "error";

  const heroCls = {
    success: "bg-accent-soft text-accent",
    waiting: "bg-warning-soft text-warning",
    error: "bg-danger-soft text-danger",
  }[tone];

  return (
    <section
      ref={topRef}
      className="card scroll-mt-6 space-y-6 p-5 sm:p-7"
      aria-live="polite"
    >
      <header className="flex flex-col items-center gap-3 text-center">
        <span
          className={`flex h-14 w-14 items-center justify-center rounded-full ${heroCls}`}
          aria-hidden
        >
          <StatusIcon tone={tone} />
        </span>
        <div className="space-y-1">
          <p className="text-xs font-semibold tracking-wider text-muted uppercase">
            Pedido {order.externalReference}
          </p>
          <h2 className="font-serif text-2xl text-foreground sm:text-3xl">
            {ORDER_STATUS_LABEL[order.status] ?? order.status}
          </h2>
          <p className="text-sm text-muted">
            Total{" "}
            <strong className="text-foreground">
              {formatCentsBRL(order.chargedTotalCents)}
            </strong>
          </p>
        </div>
        {!isFinal && countdown && (
          <p className="inline-flex items-center gap-2 rounded-full bg-warning-soft px-3.5 py-1.5 text-xs font-medium text-warning">
            Pix válido por <strong className="tabular-nums">{countdown}</strong>
          </p>
        )}
        {!isFinal && !pendingPix && pendingBoleto?.expiresAt && (
          <p className="inline-flex items-center gap-2 rounded-full bg-warning-soft px-3.5 py-1.5 text-xs font-medium text-warning">
            Vence em{" "}
            <strong>
              {new Date(pendingBoleto.expiresAt).toLocaleDateString("pt-BR")}
            </strong>
          </p>
        )}
      </header>

      {order.status === "paid" && (
        <Notice tone="success" title="Sua vaga está garantida.">
          Enviamos o link e as instruções de entrada no grupo para o seu e-mail.
          Se não encontrar, confira o spam e a aba Promoções.
        </Notice>
      )}

      {order.status === "partial" && (
        <Notice tone="waiting" title="Uma parte foi paga; falta a outra.">
          O acesso é liberado quando as duas partes forem aprovadas. Se o Pix
          expirar, o valor do cartão é estornado automaticamente.
        </Notice>
      )}

      {order.status === "pending" && pendingBoleto && (
        <Notice tone="waiting" title="Aguardando o pagamento do boleto.">
          Depois de pago, a confirmação pode levar até 3 dias úteis. Você recebe
          o acesso por e-mail assim que o banco confirmar.
        </Notice>
      )}

      {tone === "error" && (
        <Notice tone="error" title="Pagamento não concluído.">
          {order.status === "refunded"
            ? "Uma das partes não foi concluída e o valor aprovado foi estornado."
            : "A vaga voltou ao lote. Você pode tentar novamente."}
        </Notice>
      )}

      <div className="space-y-4">
        {order.legs.map((leg) => (
          <div
            key={leg.id}
            className="space-y-4 rounded-2xl border border-border bg-background/50 p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-foreground">
                {METHOD_LABEL[leg.method] ?? leg.method}
                {leg.method === "card" && leg.installments > 1
                  ? ` · ${leg.installments}x`
                  : ""}
                <span className="ml-2 font-normal text-muted">
                  {formatCentsBRL(leg.chargedAmountCents)}
                </span>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${legBadge(leg.status)}`}
              >
                {LEG_STATUS_LABEL[leg.status] ?? leg.status}
              </span>
            </div>

            {leg.method === "pix" && leg.status === "pending" && (
              <div className="grid items-center gap-5 sm:grid-cols-[auto_1fr]">
                {leg.pixQrCodeBase64 && (
                  <div className="flex justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`data:image/png;base64,${leg.pixQrCodeBase64}`}
                      alt="QR Code do Pix"
                      className="h-56 w-56 rounded-2xl border border-border bg-white p-2.5 sm:h-48 sm:w-48"
                    />
                  </div>
                )}
                {leg.pixQrCode && (
                  <div className="min-w-0 space-y-3">
                    <ol className="space-y-1 text-sm text-muted">
                      <li>1. Abra o app do seu banco e escolha Pix.</li>
                      <li>2. Escaneie o QR Code ou cole o código abaixo.</li>
                      <li>3. A confirmação aparece aqui sozinha.</li>
                    </ol>
                    <div className="rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-xs break-all text-foreground/80 select-all line-clamp-3">
                      {leg.pixQrCode}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(leg.pixQrCode!, leg.id)}
                      className="btn-primary bg-accent hover:bg-accent/90"
                    >
                      {copiedKey === leg.id ? "✓ Código copiado" : "Copiar código Pix"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {leg.method === "boleto" && leg.status === "pending" && (
              <div className="space-y-3">
                {leg.expiresAt && (
                  <p className="text-sm text-foreground">
                    <span className="text-muted">Vencimento:</span>{" "}
                    <strong>
                      {new Date(leg.expiresAt).toLocaleDateString("pt-BR")}
                    </strong>
                  </p>
                )}
                {leg.boletoBarcode && (
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-muted">
                      Linha digitável
                    </span>
                    <div className="rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-xs break-all text-foreground select-all">
                      {leg.boletoBarcode}
                    </div>
                  </div>
                )}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {leg.boletoUrl && (
                    <a
                      href={leg.boletoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-primary text-sm"
                    >
                      Abrir boleto
                    </a>
                  )}
                  {leg.boletoBarcode && (
                    <button
                      type="button"
                      onClick={() => handleCopy(leg.boletoBarcode!, leg.id)}
                      className="btn-secondary min-h-12 rounded-2xl"
                    >
                      {copiedKey === leg.id ? "✓ Copiado" : "Copiar linha digitável"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {tone === "error" && (
        <button type="button" onClick={onReset} className="btn-secondary">
          Tentar novamente
        </button>
      )}
    </section>
  );
}

function legBadge(status: string): string {
  if (status === "approved") return "bg-accent-soft text-accent";
  if (status === "pending" || status === "creating")
    return "bg-warning-soft text-warning";
  if (status === "rejected" || status === "refunded")
    return "bg-danger-soft text-danger";
  return "bg-surface-muted text-muted";
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: "success" | "waiting" | "error";
  title: string;
  children: React.ReactNode;
}) {
  const cls = {
    success: "border-accent/25 bg-accent-soft [&_strong]:text-accent",
    waiting: "border-warning/25 bg-warning-soft [&_strong]:text-warning",
    error: "border-danger/25 bg-danger-soft [&_strong]:text-danger",
  }[tone];
  return (
    <div className={`rounded-2xl border p-4 text-sm leading-relaxed ${cls}`}>
      <strong className="block font-semibold">{title}</strong>
      <span className="mt-1 block text-foreground/80">{children}</span>
    </div>
  );
}

function StatusIcon({ tone }: { tone: "success" | "waiting" | "error" }) {
  const p = {
    width: 28,
    height: 28,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (tone === "success")
    return (
      <svg {...p}>
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  if (tone === "waiting")
    return (
      <svg {...p}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  return (
    <svg {...p}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
