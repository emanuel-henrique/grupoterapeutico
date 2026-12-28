import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const documentTypeEnum = pgEnum("document_type", ["cpf", "cnpj"]);

export const paymentModeEnum = pgEnum("payment_mode", [
  "card",
  "pix",
  "boleto",
  "card_pix",
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "card",
  "pix",
  "boleto",
]);

export const orderStatusEnum = pgEnum("order_status", [
  "pending",
  "partial",
  "paid",
  "failed",
  "expired",
  "cancelled",
  "refunded",
]);

export const legStatusEnum = pgEnum("leg_status", [
  "creating",
  "pending",
  "approved",
  "rejected",
  "expired",
  "cancelled",
  "refunded",
]);

export const reservationStatusEnum = pgEnum("reservation_status", [
  "active",
  "confirmed",
  "released",
  "expired",
]);

export interface BoletoAddress {
  zipCode: string;
  streetName: string;
  streetNumber: string;
  complement?: string;
  neighborhood: string;
  city: string;
  federalUnit: string;
}

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    priceCents: integer("price_cents").notNull(),
    capacity: integer("capacity").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("batches_slug_unique").on(table.slug)],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalReference: text("external_reference").notNull(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "restrict" }),
    buyerName: text("buyer_name").notNull(),
    buyerEmail: text("buyer_email").notNull(),
    buyerDocument: text("buyer_document").notNull(),
    buyerDocumentType: documentTypeEnum("buyer_document_type").notNull(),
    buyerPhone: text("buyer_phone").notNull(),
    addressJson: jsonb("address_json").$type<BoletoAddress | null>(),
    paymentMode: paymentModeEnum("payment_mode").notNull(),
    /** Valor esperado do lote em centavos inteiros (sem juros do cartão). */
    expectedTotalCents: integer("expected_total_cents").notNull(),
    /** Valor efetivamente cobrado (incluindo juros se buyer pagar). */
    chargedTotalCents: integer("charged_total_cents").notNull(),
    status: orderStatusEnum("status").notNull().default("pending"),
    termsAcceptedAt: timestamp("terms_accepted_at", {
      withTimezone: true,
    }).notNull(),
    privacyAcceptedAt: timestamp("privacy_accepted_at", {
      withTimezone: true,
    }).notNull(),
    accessEmailSentAt: timestamp("access_email_sent_at", {
      withTimezone: true,
    }),
    accessEmailId: text("access_email_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("orders_external_ref_unique").on(table.externalReference),
    index("orders_batch_idx").on(table.batchId),
    index("orders_status_idx").on(table.status),
    index("orders_buyer_email_idx").on(table.buyerEmail),
  ],
);

export const paymentLegs = pgTable(
  "payment_legs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    method: paymentMethodEnum("method").notNull(),
    /** Parte do preço do lote alocada nesta perna (centavos inteiros). */
    amountCents: integer("amount_cents").notNull(),
    /** Valor cobrado no Mercado Pago (pode incluir juros no cartão). */
    chargedAmountCents: integer("charged_amount_cents").notNull(),
    installments: integer("installments").notNull().default(1),
    cardBrand: text("card_brand"),
    cardIssuerId: text("card_issuer_id"),
    mpOrderId: text("mp_order_id"),
    mpPaymentId: text("mp_payment_id"),
    mpPaymentMethodId: text("mp_payment_method_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: legStatusEnum("status").notNull().default("creating"),
    statusDetail: text("status_detail"),
    pixQrCode: text("pix_qr_code"),
    pixQrCodeBase64: text("pix_qr_code_base64"),
    boletoUrl: text("boleto_url"),
    boletoBarcode: text("boleto_barcode"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("payment_legs_idempotency_unique").on(table.idempotencyKey),
    uniqueIndex("payment_legs_mp_order_unique").on(table.mpOrderId),
    index("payment_legs_order_idx").on(table.orderId),
    index("payment_legs_status_idx").on(table.status),
  ],
);

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "restrict" }),
    status: reservationStatusEnum("status").notNull().default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("reservations_order_unique").on(table.orderId),
    index("reservations_batch_status_exp_idx").on(
      table.batchId,
      table.status,
      table.expiresAt,
    ),
  ],
);

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventKey: text("event_key").notNull(),
    notificationId: text("notification_id"),
    resourceId: text("resource_id").notNull(),
    topic: text("topic").notNull(),
    action: text("action"),
    requestId: text("request_id"),
    signatureTs: text("signature_ts"),
    outcome: text("outcome").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("webhook_events_key_unique").on(table.eventKey)],
);

// === Tabelas padrão do Auth.js (Drizzle Adapter) ===

export const users = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
});

export const accounts = pgTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [
    primaryKey({
      columns: [account.provider, account.providerAccountId],
    }),
  ],
);

export const sessions = pgTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => [primaryKey({ columns: [vt.identifier, vt.token] })],
);
