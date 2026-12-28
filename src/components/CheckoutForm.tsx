"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { loadMercadoPago } from "@mercadopago/sdk-js";
import {
  formatCEP,
  formatDocument,
  formatPhone,
  onlyDigits,
  validateBrazilianDocument,
} from "@/lib/documents";
import { formatCentsBRL, parseBRLInputToCents } from "@/lib/money";
import {
  OrderStatusPanel,
  type CheckoutOrderView,
} from "@/components/OrderStatusPanel";

export interface CheckoutBatchItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  capacity: number;
  availableSpots: number;
}

type PaymentMode = "card" | "boleto" | "pix" | "card_pix";

interface InstallmentOption {
  installments: number;
  installmentAmountCents: number;
  totalCents: number;
  hasInterest: boolean;
  recommendedMessage: string;
}

interface MpFieldInstance {
  mount: (containerId: string) => void;
  unmount?: () => void;
  on?: (event: string, callback: (data: { bin?: string }) => void) => void;
}

interface MpInstance {
  fields: {
    create: (
      type: "cardNumber" | "expirationDate" | "securityCode",
      options?: Record<string, unknown>,
    ) => MpFieldInstance;
    createCardToken: (params: {
      cardholderName: string;
      identificationType: "CPF" | "CNPJ";
      identificationNumber: string;
    }) => Promise<{ id: string }>;
  };
}

declare global {
  interface Window {
    MercadoPago?: new (
      publicKey: string,
      options?: { locale?: string },
    ) => MpInstance;
  }
}

const PAYMENT_BUTTONS: Array<{ mode: PaymentMode; label: string }> = [
  { mode: "card", label: "Cartão" },
  { mode: "boleto", label: "Boleto" },
  { mode: "pix", label: "Pix" },
  { mode: "card_pix", label: "Cartão + Pix" },
];

const BRAZIL_UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS",
  "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC",
  "SP", "SE", "TO",
];

export function CheckoutForm({
  batches,
  mpPublicKey,
  maxInstallments,
  interestPayer,
  refundSummary,
  boletoDays,
  pixMinutes,
  isPreviewMode,
  showDevTools,
}: {
  batches: CheckoutBatchItem[];
  mpPublicKey: string;
  maxInstallments: number;
  interestPayer: "buyer" | "seller";
  refundSummary: string;
  boletoDays: number;
  pixMinutes: number;
  isPreviewMode: boolean;
  showDevTools: boolean;
}) {
  const firstAvailable = useMemo(
    () => batches.find((b) => b.availableSpots > 0) ?? batches[0],
    [batches],
  );

  const [selectedBatchId, setSelectedBatchId] = useState(
    firstAvailable?.id ?? "",
  );
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerEmailConfirm, setBuyerEmailConfirm] = useState("");
  const [buyerDocument, setBuyerDocument] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);

  const [paymentMode, setPaymentMode] = useState<PaymentMode>("pix");

  // Boleto address
  const [zipCode, setZipCode] = useState("");
  const [streetName, setStreetName] = useState("");
  const [streetNumber, setStreetNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [city, setCity] = useState("");
  const [federalUnit, setFederalUnit] = useState("SP");

  // Card + Pix split inputs (in BRL text, parsed to integer cents)
  const [cardAmountInput, setCardAmountInput] = useState("");
  const [pixAmountInput, setPixAmountInput] = useState("");

  // Secure card metadata (NO raw card number or CVV is ever stored here)
  const [cardholderName, setCardholderName] = useState("");
  const [cardBin, setCardBin] = useState<string | null>(null);
  const [cardPaymentMethodId, setCardPaymentMethodId] = useState<string | null>(
    null,
  );
  const [cardIssuerId, setCardIssuerId] = useState<string | null>(null);
  const [installments, setInstallments] = useState(1);
  const [installmentOptions, setInstallmentOptions] = useState<
    InstallmentOption[]
  >([]);
  const [fieldsReady, setFieldsReady] = useState(false);
  const [fieldsError, setFieldsError] = useState<string | null>(null);

  const mpRef = useRef<MpInstance | null>(null);
  const mountedFieldsRef = useRef<MpFieldInstance[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [validationOkMessage, setValidationOkMessage] = useState<string | null>(
    null,
  );
  const [createdOrder, setCreatedOrder] = useState<CheckoutOrderView | null>(
    null,
  );

  const emailMismatch =
    buyerEmailConfirm.trim().length > 0 &&
    buyerEmail.trim().length > 0 &&
    buyerEmail.trim().toLowerCase() !== buyerEmailConfirm.trim().toLowerCase();

  const selectedBatch = batches.find((b) => b.id === selectedBatchId) ?? null;
  const needsCard = paymentMode === "card" || paymentMode === "card_pix";

  const parsedCardCents = useMemo(
    () => parseBRLInputToCents(cardAmountInput),
    [cardAmountInput],
  );
  const parsedPixCents = useMemo(
    () => parseBRLInputToCents(pixAmountInput),
    [pixAmountInput],
  );

  const splitSummary = useMemo(() => {
    if (!selectedBatch) return null;
    const total = selectedBatch.priceCents;
    const c = parsedCardCents ?? 0;
    const p = parsedPixCents ?? 0;
    const diff = total - (c + p);
    const valid = c > 0 && p > 0 && diff === 0;
    return { total, c, p, diff, valid };
  }, [selectedBatch, parsedCardCents, parsedPixCents]);

  // Carrega os campos seguros (iframes) do Mercado Pago apenas quando necessário.
  useEffect(() => {
    if (!needsCard || !mpPublicKey || createdOrder) {
      return;
    }

    let cancelled = false;
    setFieldsError(null);
    setFieldsReady(false);

    async function mountSecureFields() {
      try {
        await loadMercadoPago();
        if (cancelled) return;
        if (!window.MercadoPago) {
          throw new Error("SDK do Mercado Pago não carregou.");
        }

        const mp = new window.MercadoPago(mpPublicKey, { locale: "pt-BR" });
        mpRef.current = mp;

        const fieldStyle = {
          fontSize: "16px",
          fontFamily: "system-ui, -apple-system, sans-serif",
          color: "#2B241E",
          placeholderColor: "#8A7E72",
        };

        const cardNumberField = mp.fields.create("cardNumber", {
          placeholder: "0000 0000 0000 0000",
          style: fieldStyle,
        });
        const expirationField = mp.fields.create("expirationDate", {
          placeholder: "MM/AA",
          style: fieldStyle,
        });
        const securityCodeField = mp.fields.create("securityCode", {
          placeholder: "CVV",
          style: fieldStyle,
        });

        cardNumberField.mount("mp-card-number-container");
        expirationField.mount("mp-expiration-date-container");
        securityCodeField.mount("mp-security-code-container");

        if (cardNumberField.on) {
          cardNumberField.on("binChange", (data) => {
            const nextBin = data?.bin?.replace(/\D+/g, "").slice(0, 6) ?? "";
            setCardBin(nextBin.length === 6 ? nextBin : null);
          });
        }

        mountedFieldsRef.current = [
          cardNumberField,
          expirationField,
          securityCodeField,
        ];
        if (!cancelled) setFieldsReady(true);
      } catch (err) {
        if (!cancelled) {
          setFieldsError(
            err instanceof Error
              ? err.message
              : "Não foi possível carregar os campos seguros do cartão.",
          );
        }
      }
    }

    mountSecureFields();

    return () => {
      cancelled = true;
      for (const f of mountedFieldsRef.current) {
        try {
          f.unmount?.();
        } catch {
          // Ignora falha ao desmontar iframe
        }
      }
      mountedFieldsRef.current = [];
      setFieldsReady(false);
    };
  }, [needsCard, mpPublicKey, createdOrder]);

  // Busca parcelas reais no servidor ao detectar o BIN do cartão.
  useEffect(() => {
    if (!needsCard || !cardBin || !selectedBatch || !mpPublicKey) {
      setInstallmentOptions([]);
      return;
    }

    const cardTargetCents =
      paymentMode === "card_pix"
        ? parsedCardCents && parsedCardCents > 0 && parsedCardCents < selectedBatch.priceCents
          ? parsedCardCents
          : null
        : selectedBatch.priceCents;

    if (!cardTargetCents) {
      setInstallmentOptions([]);
      return;
    }

    let cancelled = false;
    const params = new URLSearchParams({
      batchId: selectedBatch.id,
      bin: cardBin,
    });
    if (paymentMode === "card_pix") {
      params.set("amountCents", String(cardTargetCents));
    }

    fetch(`/api/checkout/installments?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setCardPaymentMethodId(data.paymentMethodId ?? null);
        setCardIssuerId(data.issuerId ?? null);
        setInstallmentOptions(data.options ?? []);
        setInstallments(1);
      })
      .catch(() => {
        if (!cancelled) setInstallmentOptions([]);
      });

    return () => {
      cancelled = true;
    };
  }, [needsCard, cardBin, selectedBatch, paymentMode, parsedCardCents, mpPublicKey]);

  function buildBasePayload() {
    return {
      batchId: selectedBatchId,
      buyerName: buyerName.trim(),
      buyerEmail: buyerEmail.trim(),
      buyerEmailConfirm: buyerEmailConfirm.trim(),
      buyerDocument: buyerDocument.trim(),
      buyerPhone: buyerPhone.trim(),
      acceptedTerms,
      acceptedPrivacy,
      paymentMode,
      address:
        paymentMode === "boleto"
          ? {
              zipCode: onlyDigits(zipCode),
              streetName: streetName.trim(),
              streetNumber: streetNumber.trim(),
              complement: complement.trim(),
              neighborhood: neighborhood.trim(),
              city: city.trim(),
              federalUnit: federalUnit.trim().toUpperCase(),
            }
          : null,
      cardAmountCents:
        paymentMode === "card_pix" ? parsedCardCents ?? undefined : undefined,
      pixAmountCents:
        paymentMode === "card_pix" ? parsedPixCents ?? undefined : undefined,
    };
  }

  function runClientGuards(): string | null {
    if (!selectedBatch) return "Selecione um lote.";
    if (selectedBatch.availableSpots <= 0) {
      return "Este lote está esgotado.";
    }
    if (!acceptedTerms || !acceptedPrivacy) {
      return "É obrigatório aceitar os Termos de Uso e a Política de Privacidade.";
    }
    if (
      buyerEmail.trim().toLowerCase() !==
      buyerEmailConfirm.trim().toLowerCase()
    ) {
      return "Os e-mails informados não coincidem.";
    }
    const doc = validateBrazilianDocument(buyerDocument);
    if (!doc.valid) {
      return "CPF ou CNPJ inválido.";
    }
    if (paymentMode === "card_pix" && (!splitSummary || !splitSummary.valid)) {
      return "No Cartão + Pix, a soma dos dois valores deve ser exatamente igual ao preço do lote.";
    }
    return null;
  }

  async function handleDryRunValidate() {
    setErrorMessage(null);
    setValidationOkMessage(null);
    setFieldErrors({});

    const guard = runClientGuards();
    if (guard) {
      setErrorMessage(guard);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/checkout/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildBasePayload()),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setErrorMessage(data.error || "Dados inválidos.");
        setFieldErrors(data.fieldErrors ?? {});
      } else {
        setValidationOkMessage(
          data.warning ||
            "Validação concluída com sucesso! Nenhuma cobrança foi realizada.",
        );
      }
    } catch {
      setErrorMessage("Falha de conexão ao validar dados.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setValidationOkMessage(null);
    setFieldErrors({});

    const guard = runClientGuards();
    if (guard) {
      setErrorMessage(guard);
      return;
    }

    // Se estiver sem chaves MP configuradas, realiza apenas a validação de servidor (Etapa 3).
    if (!mpPublicKey && (needsCard || isPreviewMode)) {
      await handleDryRunValidate();
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = buildBasePayload();

      if (needsCard) {
        if (!mpRef.current || !fieldsReady) {
          throw new Error(
            "Os campos seguros do cartão ainda estão carregando. Aguarde um instante.",
          );
        }
        const doc = validateBrazilianDocument(buyerDocument);
        if (!doc.valid || !doc.type) {
          throw new Error("CPF ou CNPJ inválido.");
        }
        if (!cardPaymentMethodId) {
          throw new Error(
            "Digite o número completo do cartão para identificar a bandeira.",
          );
        }
        const tokenRes = await mpRef.current.fields.createCardToken({
          cardholderName: (cardholderName || buyerName).trim(),
          identificationType: doc.type.toUpperCase() as "CPF" | "CNPJ",
          identificationNumber: doc.digits,
        });
        if (!tokenRes?.id) {
          throw new Error("Não foi possível gerar o token seguro do cartão.");
        }

        // Envia SOMENTE token, bandeira, emissor e número de parcelas.
        payload.card = {
          token: tokenRes.id,
          paymentMethodId: cardPaymentMethodId,
          issuerId: cardIssuerId,
          installments,
        };
      }

      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(
          data.error || "Não foi possível concluir o pagamento.",
        );
        setFieldErrors(data.fieldErrors ?? {});
        return;
      }

      setCreatedOrder(data as CheckoutOrderView);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Erro ao processar pagamento.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (createdOrder) {
    return (
      <OrderStatusPanel
        initialOrder={createdOrder}
        onReset={() => setCreatedOrder(null)}
      />
    );
  }

  const selectedInstallment = installmentOptions.find(
    (o) => o.installments === installments,
  );
  const cardChargeCents =
    paymentMode === "card"
      ? selectedInstallment?.totalCents ?? selectedBatch?.priceCents ?? 0
      : paymentMode === "card_pix"
        ? selectedInstallment?.totalCents ?? parsedCardCents ?? 0
        : 0;
  const summaryTotalCents =
    paymentMode === "card"
      ? cardChargeCents
      : paymentMode === "card_pix"
        ? cardChargeCents + (parsedPixCents ?? 0)
        : selectedBatch?.priceCents ?? 0;
  const interestCents =
    selectedBatch && needsCard && selectedInstallment?.hasInterest
      ? Math.max(0, summaryTotalCents - selectedBatch.priceCents)
      : 0;

  const paymentSubtitle: Record<PaymentMode, string> = {
    card: `Até ${maxInstallments}x`,
    boleto: `Vence em ${boletoDays} dia${boletoDays === 1 ? "" : "s"}`,
    pix: "Aprovação na hora",
    card_pix: "Divida o valor",
  };

  const submitLabel = submitting
    ? "Processando…"
    : isPreviewMode || (!mpPublicKey && needsCard)
      ? "Validar dados sem cobrar"
      : paymentMode === "pix"
        ? "Gerar Pix"
        : paymentMode === "boleto"
          ? "Gerar boleto"
          : paymentMode === "card_pix"
            ? "Pagar cartão e gerar Pix"
            : "Pagar com cartão";

  const err = (key: string) =>
    fieldErrors[key] ? (
      <p className="text-xs text-danger">{fieldErrors[key]}</p>
    ) : null;

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5 sm:space-y-6">
      {isPreviewMode && (
        <div className="rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3 text-xs leading-relaxed text-warning">
          <strong>Modo de exemplo:</strong> o banco ou as credenciais de teste do
          Mercado Pago ainda não estão configurados. Dá para navegar e validar o
          formulário sem cobrar.
        </div>
      )}

      {/* 1. Lote */}
      <section className="card space-y-4 p-5 sm:p-6">
        <StepTitle n={1} title="Escolha seu lote" />
        <div className="space-y-2.5" role="radiogroup" aria-label="Lotes">
          {batches.length === 0 && (
            <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">
              Nenhum lote disponível no momento.
            </p>
          )}
          {batches.map((batch) => {
            const selected = batch.id === selectedBatchId;
            const soldOut = batch.availableSpots <= 0;
            const fewLeft = !soldOut && batch.availableSpots <= 5;
            return (
              <button
                key={batch.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={soldOut}
                onClick={() => setSelectedBatchId(batch.id)}
                className={`flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition ${
                  selected
                    ? "border-primary bg-primary-soft/60 ring-4 ring-primary/10"
                    : "border-border bg-surface hover:border-border-strong"
                } ${soldOut ? "cursor-not-allowed opacity-55" : ""}`}
              >
                <span
                  aria-hidden
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                    selected ? "border-primary" : "border-border-strong"
                  }`}
                >
                  {selected && (
                    <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-foreground">
                    {batch.name}
                  </span>
                  {batch.description && (
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                      {batch.description}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-right">
                  <span
                    className={`block text-lg font-bold ${soldOut ? "text-muted line-through" : "text-primary"}`}
                  >
                    {formatCentsBRL(batch.priceCents)}
                  </span>
                  <span
                    className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      soldOut
                        ? "bg-danger-soft text-danger"
                        : fewLeft
                          ? "bg-warning-soft text-warning"
                          : "bg-accent-soft text-accent"
                    }`}
                  >
                    {soldOut
                      ? "Esgotado"
                      : fewLeft
                        ? `Últimas ${batch.availableSpots}`
                        : `${batch.availableSpots} vagas`}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Dados */}
      <section className="card space-y-4 p-5 sm:p-6">
        <StepTitle n={2} title="Seus dados" />

        <div className="space-y-1.5">
          <label htmlFor="buyerName" className="label">
            Nome completo
          </label>
          <input
            id="buyerName"
            type="text"
            autoComplete="name"
            required
            value={buyerName}
            onChange={(e) => setBuyerName(e.target.value)}
            placeholder="Maria da Silva"
            aria-invalid={Boolean(fieldErrors.buyerName)}
            className="input"
          />
          {err("buyerName")}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="buyerEmail" className="label">
              E-mail
            </label>
            <input
              id="buyerEmail"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={buyerEmail}
              onChange={(e) => setBuyerEmail(e.target.value)}
              placeholder="maria@email.com"
              aria-invalid={Boolean(fieldErrors.buyerEmail)}
              className="input"
            />
            {err("buyerEmail")}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="buyerEmailConfirm" className="label">
              Confirme o e-mail
            </label>
            <input
              id="buyerEmailConfirm"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={buyerEmailConfirm}
              onChange={(e) => setBuyerEmailConfirm(e.target.value)}
              placeholder="Digite de novo"
              aria-invalid={
                Boolean(fieldErrors.buyerEmailConfirm) || emailMismatch
              }
              className="input"
            />
            {emailMismatch ? (
              <p className="text-xs text-danger">Os e-mails não coincidem.</p>
            ) : (
              err("buyerEmailConfirm")
            )}
          </div>
        </div>
        <p className="-mt-1 text-xs text-muted">
          É para este e-mail que enviaremos o acesso ao grupo.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="buyerDocument" className="label">
              CPF ou CNPJ
            </label>
            <input
              id="buyerDocument"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              required
              value={buyerDocument}
              onChange={(e) => setBuyerDocument(formatDocument(e.target.value))}
              placeholder="000.000.000-00"
              aria-invalid={Boolean(fieldErrors.buyerDocument)}
              className="input"
            />
            {err("buyerDocument")}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="buyerPhone" className="label">
              Telefone (WhatsApp)
            </label>
            <input
              id="buyerPhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              required
              value={buyerPhone}
              onChange={(e) => setBuyerPhone(formatPhone(e.target.value))}
              placeholder="(11) 99999-9999"
              aria-invalid={Boolean(fieldErrors.buyerPhone)}
              className="input"
            />
            {err("buyerPhone")}
          </div>
        </div>
      </section>

      {/* 3. Pagamento */}
      <section className="card space-y-5 p-5 sm:p-6">
        <StepTitle n={3} title="Forma de pagamento" />

        <div
          className="grid grid-cols-2 gap-2.5"
          role="radiogroup"
          aria-label="Forma de pagamento"
        >
          {PAYMENT_BUTTONS.map((btn) => {
            const active = paymentMode === btn.mode;
            return (
              <button
                key={btn.mode}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setPaymentMode(btn.mode);
                  setErrorMessage(null);
                  setValidationOkMessage(null);
                }}
                className={`flex min-h-[84px] flex-col items-start justify-between gap-2 rounded-2xl border p-3.5 text-left transition ${
                  active
                    ? "border-primary bg-primary text-white shadow-md shadow-primary/20"
                    : "border-border bg-surface text-foreground hover:border-border-strong hover:bg-background/60"
                }`}
              >
                <PaymentIcon mode={btn.mode} active={active} />
                <span>
                  <span className="block text-sm font-semibold">
                    {btn.label}
                  </span>
                  <span
                    className={`block text-[11px] ${active ? "text-white/80" : "text-muted"}`}
                  >
                    {paymentSubtitle[btn.mode]}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Cartão + Pix: divisão do valor */}
        {paymentMode === "card_pix" && selectedBatch && (
          <div className="space-y-3 rounded-2xl border border-border bg-background/50 p-4">
            <p className="text-sm leading-relaxed text-muted">
              Divida{" "}
              <strong className="text-foreground">
                {formatCentsBRL(selectedBatch.priceCents)}
              </strong>{" "}
              entre cartão e Pix. O acesso só é liberado com as duas partes
              pagas; se uma falhar, a outra é cancelada ou estornada.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="cardAmount" className="label">
                  No cartão
                </label>
                <MoneyInput
                  id="cardAmount"
                  value={cardAmountInput}
                  onChange={(v) => {
                    setCardAmountInput(v);
                    const c = parseBRLInputToCents(v);
                    if (c !== null && c > 0 && c < selectedBatch.priceCents) {
                      setPixAmountInput(
                        formatCentsInput(selectedBatch.priceCents - c),
                      );
                    }
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="pixAmount" className="label">
                  No Pix
                </label>
                <MoneyInput
                  id="pixAmount"
                  value={pixAmountInput}
                  onChange={(v) => {
                    setPixAmountInput(v);
                    const p = parseBRLInputToCents(v);
                    if (p !== null && p > 0 && p < selectedBatch.priceCents) {
                      setCardAmountInput(
                        formatCentsInput(selectedBatch.priceCents - p),
                      );
                    }
                  }}
                />
              </div>
            </div>
            {splitSummary && (splitSummary.c > 0 || splitSummary.p > 0) && (
              <p
                className={`text-xs font-medium ${splitSummary.valid ? "text-accent" : "text-warning"}`}
              >
                {splitSummary.valid
                  ? `✓ Soma confere: ${formatCentsBRL(splitSummary.total)}`
                  : splitSummary.diff > 0
                    ? `Faltam ${formatCentsBRL(splitSummary.diff)} para fechar o valor.`
                    : `Passou ${formatCentsBRL(Math.abs(splitSummary.diff))} do valor.`}
              </p>
            )}
          </div>
        )}

        {/* Cartão: campos seguros do Mercado Pago */}
        {needsCard && (
          <div className="space-y-4">
            {!mpPublicKey ? (
              <div className="rounded-2xl border border-warning/25 bg-warning-soft p-4 text-xs text-warning">
                Configure <code>NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY</code> para
                carregar os campos seguros do cartão.
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="cardholderName" className="label">
                    Nome impresso no cartão
                  </label>
                  <input
                    id="cardholderName"
                    type="text"
                    autoComplete="cc-name"
                    value={cardholderName}
                    onChange={(e) => setCardholderName(e.target.value)}
                    placeholder="Como aparece no cartão"
                    className="input"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="label">Número do cartão</span>
                  <div id="mp-card-number-container" className="secure-field" />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <span className="label">Validade</span>
                    <div
                      id="mp-expiration-date-container"
                      className="secure-field"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <span className="label">CVV</span>
                    <div
                      id="mp-security-code-container"
                      className="secure-field"
                    />
                  </div>
                </div>

                {!fieldsReady && !fieldsError && (
                  <p className="text-xs text-muted">
                    Carregando campos seguros…
                  </p>
                )}
                {fieldsError && (
                  <p className="text-xs text-danger">{fieldsError}</p>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="installments" className="label">
                    Parcelas{" "}
                    <span className="font-normal text-muted">
                      (até {maxInstallments}x
                      {interestPayer === "seller" ? " sem juros" : ""})
                    </span>
                  </label>
                  <select
                    id="installments"
                    value={installments}
                    onChange={(e) => setInstallments(Number(e.target.value))}
                    disabled={installmentOptions.length === 0}
                    className="input disabled:opacity-70"
                  >
                    {installmentOptions.length > 0 ? (
                      installmentOptions.map((opt) => (
                        <option key={opt.installments} value={opt.installments}>
                          {opt.installments}x de{" "}
                          {formatCentsBRL(opt.installmentAmountCents)}
                          {opt.hasInterest
                            ? ` (total ${formatCentsBRL(opt.totalCents)})`
                            : " sem juros"}
                        </option>
                      ))
                    ) : (
                      <option value={1}>Digite o número do cartão</option>
                    )}
                  </select>
                </div>

                <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
                  <LockIcon />
                  Número, validade e CVV são digitados em campos protegidos do
                  Mercado Pago e não passam pelo nosso servidor.
                </p>
              </>
            )}
          </div>
        )}

        {paymentMode === "pix" && (
          <InfoNote>
            Depois de confirmar, aparecem o <strong>QR Code</strong> e o código{" "}
            <strong>copia e cola</strong>. Sua vaga fica reservada por{" "}
            {pixMinutes} minutos enquanto o Pix estiver válido.
          </InfoNote>
        )}

        {paymentMode === "card_pix" && (
          <InfoNote>
            Primeiro o cartão é processado; em seguida aparece o Pix da outra
            parte. Sua vaga fica reservada por {pixMinutes} minutos.
          </InfoNote>
        )}

        {/* Boleto: endereço exigido */}
        {paymentMode === "boleto" && (
          <div className="space-y-4">
            <InfoNote>
              O banco exige o endereço completo para registrar o boleto. Sua
              vaga fica reservada até a confirmação, que pode levar até 3 dias
              úteis depois do pagamento.
            </InfoNote>
            <div className="grid grid-cols-6 gap-3">
              <div className="col-span-3 space-y-1.5 sm:col-span-2">
                <label htmlFor="zipCode" className="label">
                  CEP
                </label>
                <input
                  id="zipCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  value={zipCode}
                  onChange={(e) => setZipCode(formatCEP(e.target.value))}
                  placeholder="00000-000"
                  className="input"
                />
              </div>
              <div className="col-span-3 space-y-1.5 sm:col-span-1">
                <label htmlFor="federalUnit" className="label">
                  UF
                </label>
                <select
                  id="federalUnit"
                  value={federalUnit}
                  autoComplete="address-level1"
                  onChange={(e) => setFederalUnit(e.target.value)}
                  className="input"
                >
                  {BRAZIL_UFS.map((uf) => (
                    <option key={uf} value={uf}>
                      {uf}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-6 space-y-1.5 sm:col-span-3">
                <label htmlFor="city" className="label">
                  Cidade
                </label>
                <input
                  id="city"
                  type="text"
                  autoComplete="address-level2"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="São Paulo"
                  className="input"
                />
              </div>
              <div className="col-span-6 space-y-1.5 sm:col-span-4">
                <label htmlFor="streetName" className="label">
                  Rua / Avenida
                </label>
                <input
                  id="streetName"
                  type="text"
                  autoComplete="address-line1"
                  value={streetName}
                  onChange={(e) => setStreetName(e.target.value)}
                  placeholder="Av. Paulista"
                  className="input"
                />
              </div>
              <div className="col-span-2 space-y-1.5 sm:col-span-2">
                <label htmlFor="streetNumber" className="label">
                  Número
                </label>
                <input
                  id="streetNumber"
                  type="text"
                  inputMode="numeric"
                  value={streetNumber}
                  onChange={(e) => setStreetNumber(e.target.value)}
                  placeholder="1000"
                  className="input"
                />
              </div>
              <div className="col-span-4 space-y-1.5 sm:col-span-3">
                <label htmlFor="neighborhood" className="label">
                  Bairro
                </label>
                <input
                  id="neighborhood"
                  type="text"
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  placeholder="Bela Vista"
                  className="input"
                />
              </div>
              <div className="col-span-6 space-y-1.5 sm:col-span-3">
                <label htmlFor="complement" className="label">
                  Complemento{" "}
                  <span className="font-normal text-muted">(opcional)</span>
                </label>
                <input
                  id="complement"
                  type="text"
                  autoComplete="address-line2"
                  value={complement}
                  onChange={(e) => setComplement(e.target.value)}
                  placeholder="Apto, bloco…"
                  className="input"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Resumo e confirmação */}
      <section className="card space-y-4 p-5 sm:p-6">
        {selectedBatch && (
          <dl className="space-y-2 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted">{selectedBatch.name}</dt>
              <dd className="font-medium text-foreground">
                {formatCentsBRL(selectedBatch.priceCents)}
              </dd>
            </div>
            {interestCents > 0 && (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted">Juros do parcelamento</dt>
                <dd className="text-foreground">
                  {formatCentsBRL(interestCents)}
                </dd>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
              <dt className="font-semibold text-foreground">Total</dt>
              <dd className="text-right text-xl font-bold text-primary">
                {formatCentsBRL(summaryTotalCents)}
                {needsCard &&
                  selectedInstallment &&
                  selectedInstallment.installments > 1 && (
                    <span className="block text-xs font-normal text-muted">
                      {paymentMode === "card_pix" ? "cartão em " : ""}
                      {selectedInstallment.installments}x de{" "}
                      {formatCentsBRL(selectedInstallment.installmentAmountCents)}
                    </span>
                  )}
              </dd>
            </div>
          </dl>
        )}

        <div className="space-y-3 rounded-2xl bg-background/60 p-4">
          <Checkbox checked={acceptedTerms} onChange={setAcceptedTerms}>
            Li e aceito os{" "}
            <Link
              href="/termos"
              target="_blank"
              className="font-semibold text-primary underline underline-offset-2"
            >
              Termos de Uso
            </Link>{" "}
            e a política de reembolso.
          </Checkbox>
          <Checkbox checked={acceptedPrivacy} onChange={setAcceptedPrivacy}>
            Li e concordo com a{" "}
            <Link
              href="/privacidade"
              target="_blank"
              className="font-semibold text-primary underline underline-offset-2"
            >
              Política de Privacidade (LGPD)
            </Link>
            .
          </Checkbox>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-2xl border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger"
          >
            {errorMessage}
          </div>
        )}
        {validationOkMessage && (
          <div
            role="status"
            className="rounded-2xl border border-accent/25 bg-accent-soft px-4 py-3 text-sm text-accent"
          >
            {validationOkMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={
            submitting || !selectedBatch || selectedBatch.availableSpots <= 0
          }
          className="btn-primary"
        >
          {submitting && <Spinner />}
          {submitLabel}
        </button>

        {showDevTools && !isPreviewMode && (
          <button
            type="button"
            disabled={submitting}
            onClick={handleDryRunValidate}
            className="btn-secondary text-xs text-muted"
          >
            [dev] Validar dados no servidor sem cobrar
          </button>
        )}

        <p className="text-center text-xs leading-relaxed text-muted">
          {refundSummary}
        </p>
      </section>
    </form>
  );
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <h2 className="flex items-center gap-3 font-serif text-xl text-foreground sm:text-[22px]">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary font-sans text-sm font-semibold text-white">
        {n}
      </span>
      {title}
    </h2>
  );
}

function InfoNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-background/50 p-4 text-sm leading-relaxed text-muted [&_strong]:text-foreground">
      {children}
    </div>
  );
}

function Checkbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground/90">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        required
        className="mt-0.5 h-5 w-5 shrink-0 rounded border-border accent-primary"
      />
      <span>{children}</span>
    </label>
  );
}

function formatCentsInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

function MoneyInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-sm text-muted">
        R$
      </span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ""))}
        placeholder="0,00"
        className="input pl-10"
      />
    </div>
  );
}

function Spinner() {
  return (
    <svg
      className="h-4 w-4 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="3"
      />
      <path
        d="M22 12a10 10 0 0 0-10-10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      className="mt-0.5 h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function PaymentIcon({ mode, active }: { mode: PaymentMode; active: boolean }) {
  const common = {
    className: `h-6 w-6 ${active ? "text-white" : "text-primary"}`,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (mode === "card") {
    return (
      <svg {...common}>
        <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
        <path d="M2.5 10h19M6.5 15h4" />
      </svg>
    );
  }
  if (mode === "boleto") {
    return (
      <svg {...common}>
        <path d="M4 5v14M7 5v14M10 5v14M14 5v14M16.5 5v14M20 5v14" />
      </svg>
    );
  }
  if (mode === "pix") {
    return (
      <svg {...common}>
        <path d="M12 2.8 21.2 12 12 21.2 2.8 12z" />
        <path d="M8.5 12h7" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="2" y="7" width="13" height="10" rx="2" />
      <path d="M2 11h13" />
      <path d="M18.5 7.5 22 11l-3.5 3.5L15 11z" />
    </svg>
  );
}
