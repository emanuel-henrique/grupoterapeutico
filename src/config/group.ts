/**
 * Configuração centralizada do grupo Reconectar SER.
 *
 * ATENÇÃO: Campos marcados com [EXEMPLO] devem ser substituídos pelos dados reais
 * antes da publicação em produção (via variáveis de ambiente ou edição deste arquivo).
 */

export type InterestPayer = "buyer" | "seller";

export interface SampleBatchSeed {
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  capacity: number;
  sortOrder: number;
}

export const groupConfig = {
  /** Nome oficial do grupo (já definido). */
  name: "Reconectar SER",

  /** [EXEMPLO] Descrição curta exibida no topo do checkout. */
  shortDescription:
    "[EXEMPLO] Uma jornada guiada de autoconhecimento, escuta e reconexão em grupo. Substitua esta descrição curta pelo texto oficial.",

  /** [EXEMPLO] Imagem de capa em /public. */
  coverImage: "/reconectar-ser-cover.svg",
  coverImageAlt: "Reconectar SER — imagem de capa (exemplo)",

  /** Paleta de cores principal (espelhada em src/app/globals.css). */
  theme: {
    primary: "#6B4E3D", // Terracota acolhedor
    primaryHover: "#543D30",
    accent: "#4E6B5A", // Verde sálvia sereno
    surface: "#FFFDF9", // Creme suave
    background: "#F5EFE6", // Areia clara
    border: "#E2D7C7",
    foreground: "#2B241E",
    muted: "#6E6257",
  },

  /** Configurações de pagamento e parcelamento. */
  payments: {
    /** [EXEMPLO] Máximo de parcelas no cartão de crédito. */
    maxInstallments: 6,
    /** [EXEMPLO] Quem paga os juros do parcelamento: "buyer" (compradora) ou "seller" (responsável). */
    interestPayer: "buyer" as InterestPayer,
    /** Prazo de expiração do Pix em minutos (também controla o tempo de reserva da vaga). */
    pixExpirationMinutes: 30,
    /** Prazo de vencimento do Boleto em dias corridos a partir da emissão. */
    boletoExpirationDays: 3,
    /** Identificador padrão de boleto no Mercado Pago (pode ser sobrescrito via env). */
    defaultBoletoMethodId:
      process.env.MERCADOPAGO_BOLETO_PAYMENT_METHOD_ID || "boleto",
    /**
     * Dias corridos extras em que a vaga continua reservada após o vencimento do boleto.
     * Um boleto pago no dia do vencimento pode levar até 3 dias úteis para compensar;
     * sem essa margem, a vaga de quem já pagou poderia ser liberada antes da confirmação.
     */
    boletoCompensationDays: 5,
    /** Duração máxima de reserva enquanto um cartão síncrono está sendo processado (minutos). */
    cardProcessingReservationMinutes: 15,
  },

  /** [EXEMPLO] Regra de reembolso exibida no checkout e nos termos. */
  refundPolicy: {
    summary:
      "[EXEMPLO] Você pode solicitar cancelamento e reembolso integral em até 7 dias corridos após a confirmação da compra, nos termos do art. 49 do Código de Defesa do Consumidor.",
    details: [
      "[EXEMPLO] Solicitações dentro do prazo legal de 7 dias corridos após o pagamento são reembolsadas integralmente pelo mesmo meio de pagamento utilizado.",
      "[EXEMPLO] Em compras na modalidade Cartão + Pix, caso uma das partes seja recusada ou expire, o valor da outra parte aprovada é cancelado ou estornado automaticamente.",
      "[EXEMPLO] Substitua estas cláusulas pela regra oficial de reembolso após o prazo legal de 7 dias, se aplicável.",
    ],
  },

  /** [EXEMPLO] Lotes fictícios usados apenas no seed inicial de desenvolvimento/teste. */
  sampleBatches: [
    {
      slug: "lote-exemplo-1",
      name: "1º Lote — Exemplo",
      description: "[EXEMPLO] Valor promocional fictício para testes.",
      priceCents: 19700,
      capacity: 15,
      sortOrder: 1,
    },
    {
      slug: "lote-exemplo-2",
      name: "2º Lote — Exemplo",
      description: "[EXEMPLO] Segundo lote fictício para testes.",
      priceCents: 24700,
      capacity: 20,
      sortOrder: 2,
    },
  ] satisfies SampleBatchSeed[],

  /** Prazo de guarda de dados para LGPD ([EXEMPLO]). */
  dataRetentionText:
    "[EXEMPLO] Os dados de compra e comprovantes fiscais são mantidos pelo prazo legal mínimo de 5 anos (CTN/Código Civil) para cumprimento de obrigação legal e defesa em processos. Dados de contato não vinculados a obrigação fiscal podem ser excluídos mediante solicitação.",
} as const;

export function getOwnerConfig() {
  return {
    name: process.env.OWNER_NAME || "[EXEMPLO] Nome da Responsável",
    document: process.env.OWNER_DOCUMENT || "[EXEMPLO] 000.000.000-00",
    email:
      process.env.OWNER_EMAIL ||
      process.env.ADMIN_EMAIL ||
      "responsavel@exemplo.com.br",
  };
}

export function getGroupAccessConfig() {
  return {
    link:
      process.env.GROUP_ACCESS_LINK ||
      "https://chat.whatsapp.com/EXEMPLO-LINK-DO-GRUPO",
    instructions:
      process.env.GROUP_ACCESS_INSTRUCTIONS ||
      "[EXEMPLO] Este é um texto de exemplo. Clique no link acima para entrar no grupo oficial do Reconectar SER. Em caso de dúvidas, responda este e-mail.",
  };
}

export function isExampleOwnerConfigured(): boolean {
  return !process.env.OWNER_NAME || !process.env.OWNER_DOCUMENT;
}
