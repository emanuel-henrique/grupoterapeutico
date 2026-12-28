/**
 * DDL SQL espelhando src/db/schema.ts para uso em testes com PGlite e bootstrap local.
 */
export const SCHEMA_DDL = `
DO $$ BEGIN
  CREATE TYPE "document_type" AS ENUM ('cpf', 'cnpj');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "payment_mode" AS ENUM ('card', 'pix', 'boleto', 'card_pix');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "payment_method" AS ENUM ('card', 'pix', 'boleto');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "order_status" AS ENUM ('pending', 'partial', 'paid', 'failed', 'expired', 'cancelled', 'refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "leg_status" AS ENUM ('creating', 'pending', 'approved', 'rejected', 'expired', 'cancelled', 'refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "reservation_status" AS ENUM ('active', 'confirmed', 'released', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "price_cents" integer NOT NULL,
  "capacity" integer NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "batches_slug_unique" ON "batches" ("slug");

CREATE TABLE IF NOT EXISTS "orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "external_reference" text NOT NULL,
  "batch_id" uuid NOT NULL REFERENCES "batches"("id") ON DELETE restrict,
  "buyer_name" text NOT NULL,
  "buyer_email" text NOT NULL,
  "buyer_document" text NOT NULL,
  "buyer_document_type" "document_type" NOT NULL,
  "buyer_phone" text NOT NULL,
  "address_json" jsonb,
  "payment_mode" "payment_mode" NOT NULL,
  "expected_total_cents" integer NOT NULL,
  "charged_total_cents" integer NOT NULL,
  "status" "order_status" DEFAULT 'pending' NOT NULL,
  "terms_accepted_at" timestamp with time zone NOT NULL,
  "privacy_accepted_at" timestamp with time zone NOT NULL,
  "access_email_sent_at" timestamp with time zone,
  "access_email_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "orders_external_ref_unique" ON "orders" ("external_reference");
CREATE INDEX IF NOT EXISTS "orders_batch_idx" ON "orders" ("batch_id");
CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "orders" ("status");
CREATE INDEX IF NOT EXISTS "orders_buyer_email_idx" ON "orders" ("buyer_email");

CREATE TABLE IF NOT EXISTS "payment_legs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE cascade,
  "method" "payment_method" NOT NULL,
  "amount_cents" integer NOT NULL,
  "charged_amount_cents" integer NOT NULL,
  "installments" integer DEFAULT 1 NOT NULL,
  "card_brand" text,
  "card_issuer_id" text,
  "mp_order_id" text,
  "mp_payment_id" text,
  "mp_payment_method_id" text,
  "idempotency_key" text NOT NULL,
  "status" "leg_status" DEFAULT 'creating' NOT NULL,
  "status_detail" text,
  "pix_qr_code" text,
  "pix_qr_code_base64" text,
  "boleto_url" text,
  "boleto_barcode" text,
  "expires_at" timestamp with time zone,
  "paid_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "refunded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_legs_idempotency_unique" ON "payment_legs" ("idempotency_key");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_legs_mp_order_unique" ON "payment_legs" ("mp_order_id");
CREATE INDEX IF NOT EXISTS "payment_legs_order_idx" ON "payment_legs" ("order_id");
CREATE INDEX IF NOT EXISTS "payment_legs_status_idx" ON "payment_legs" ("status");

CREATE TABLE IF NOT EXISTS "reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE cascade,
  "batch_id" uuid NOT NULL REFERENCES "batches"("id") ON DELETE restrict,
  "status" "reservation_status" DEFAULT 'active' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "reservations_order_unique" ON "reservations" ("order_id");
CREATE INDEX IF NOT EXISTS "reservations_batch_status_exp_idx" ON "reservations" ("batch_id", "status", "expires_at");

CREATE TABLE IF NOT EXISTS "webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_key" text NOT NULL,
  "notification_id" text,
  "resource_id" text NOT NULL,
  "topic" text NOT NULL,
  "action" text,
  "request_id" text,
  "signature_ts" text,
  "outcome" text NOT NULL,
  "processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "webhook_events_key_unique" ON "webhook_events" ("event_key");

CREATE TABLE IF NOT EXISTS "user" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text,
  "email" text UNIQUE,
  "emailVerified" timestamp,
  "image" text
);

CREATE TABLE IF NOT EXISTS "account" (
  "userId" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "type" text NOT NULL,
  "provider" text NOT NULL,
  "providerAccountId" text NOT NULL,
  "refresh_token" text,
  "access_token" text,
  "expires_at" integer,
  "token_type" text,
  "scope" text,
  "id_token" text,
  "session_state" text,
  PRIMARY KEY ("provider", "providerAccountId")
);

CREATE TABLE IF NOT EXISTS "session" (
  "sessionToken" text PRIMARY KEY NOT NULL,
  "userId" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "expires" timestamp NOT NULL
);

CREATE TABLE IF NOT EXISTS "verificationToken" (
  "identifier" text NOT NULL,
  "token" text NOT NULL,
  "expires" timestamp NOT NULL,
  PRIMARY KEY ("identifier", "token")
);
`;
