/**
 * Utilitários de moeda em centavos inteiros.
 * Nenhuma conta monetária usa float para decidir valores cobrados.
 */

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCentsBRL(cents: number): string {
  assertIntegerCents(cents);
  return brlFormatter.format(cents / 100);
}

export function assertIntegerCents(cents: number): number {
  if (!Number.isInteger(cents) || !Number.isSafeInteger(cents)) {
    throw new Error(`Valor em centavos inválido: ${String(cents)}`);
  }
  return cents;
}

/**
 * Converte centavos inteiros para string decimal no formato exigido pela
 * Orders API do Mercado Pago (ex.: 19750 -> "197.50").
 */
export function centsToApiAmount(cents: number): string {
  assertIntegerCents(cents);
  if (cents < 0) {
    throw new Error("Valor para API não pode ser negativo.");
  }
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

/**
 * Converte string decimal retornada pela API do Mercado Pago (ex.: "197.50" ou "197")
 * para centavos inteiros sem imprecisão de ponto flutuante.
 */
export function apiAmountToCents(amount: string | number): number {
  const raw = typeof amount === "number" ? amount.toFixed(2) : String(amount).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) {
    throw new Error(`Valor monetário inválido da API: "${raw}"`);
  }
  const whole = Number(match[1]);
  const fracStr = (match[2] ?? "").padEnd(2, "0");
  const frac = Number(fracStr);
  const total = whole * 100 + frac;
  return assertIntegerCents(total);
}

/**
 * Converte texto digitado em pt-BR (ex.: "100", "100,5", "R$ 1.234,56") para centavos inteiros.
 * Retorna null se o texto estiver vazio ou inválido.
 */
export function parseBRLInputToCents(input: string): number | null {
  const cleaned = input.replace(/R\$/gi, "").replace(/\s+/g, "").trim();
  if (!cleaned) return null;

  // Aceita "1.234,56", "1234,56", "1234.56" ou "1234"
  let normalized = cleaned;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (cleaned.includes(",")) {
    normalized = cleaned.replace(",", ".");
  }

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) return null;

  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const total = whole * 100 + frac;
  if (!Number.isSafeInteger(total)) return null;
  return total;
}
