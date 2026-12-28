import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import type { AppDatabase } from "@/db/types";
import {
  batches,
  orders,
  paymentLegs,
  reservations,
  type BoletoAddress,
} from "@/db/schema";
import type { DocumentType } from "@/lib/documents";

export class SoldOutError extends Error {
  constructor(message = "Não há mais vagas disponíveis neste lote.") {
    super(message);
    this.name = "SoldOutError";
  }
}

export class BatchNotFoundError extends Error {
  constructor(message = "Lote não encontrado ou indisponível.") {
    super(message);
    this.name = "BatchNotFoundError";
  }
}

export interface BatchAvailability {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  capacity: number;
  confirmedCount: number;
  activeReservationsCount: number;
  availableSpots: number;
  isActive: boolean;
  sortOrder: number;
}

/**
 * Consulta todos os lotes ativos calculando vagas ocupadas
 * (confirmadas + reservas ativas ainda dentro da validade).
 */
export async function listActiveBatchesWithAvailability(
  db: AppDatabase,
  now: Date = new Date(),
): Promise<BatchAvailability[]> {
  const rows = await db
    .select()
    .from(batches)
    .where(eq(batches.isActive, true))
    .orderBy(asc(batches.sortOrder), asc(batches.createdAt));

  if (rows.length === 0) return [];

  const counts = await db
    .select({
      batchId: reservations.batchId,
      confirmedCount: sql<number>`count(*) filter (where ${reservations.status} = 'confirmed')::int`,
      activeCount: sql<number>`count(*) filter (where ${reservations.status} = 'active' and ${reservations.expiresAt} > ${now})::int`,
    })
    .from(reservations)
    .where(
      or(
        eq(reservations.status, "confirmed"),
        and(eq(reservations.status, "active"), gt(reservations.expiresAt, now)),
      ),
    )
    .groupBy(reservations.batchId);

  const countMap = new Map(counts.map((c) => [c.batchId, c]));

  return rows.map((batch) => {
    const stat = countMap.get(batch.id);
    const confirmedCount = Number(stat?.confirmedCount ?? 0);
    const activeReservationsCount = Number(stat?.activeCount ?? 0);
    const availableSpots = Math.max(
      0,
      batch.capacity - confirmedCount - activeReservationsCount,
    );

    return {
      id: batch.id,
      slug: batch.slug,
      name: batch.name,
      description: batch.description,
      priceCents: batch.priceCents,
      capacity: batch.capacity,
      confirmedCount,
      activeReservationsCount,
      availableSpots,
      isActive: batch.isActive,
      sortOrder: batch.sortOrder,
    };
  });
}

export interface CreateOrderWithReservationInput {
  batchId: string;
  externalReference: string;
  buyerName: string;
  buyerEmail: string;
  buyerDocument: string;
  buyerDocumentType: DocumentType;
  buyerPhone: string;
  addressJson: BoletoAddress | null;
  paymentMode: "card" | "pix" | "boleto" | "card_pix";
  reservationExpiresAt: Date;
  termsAcceptedAt: Date;
  privacyAcceptedAt: Date;
  /** Pernas de pagamento: validadas contra o preço real do lote dentro da transação. */
  legs: Array<{
    method: "card" | "pix" | "boleto";
    amountCents: number;
    chargedAmountCents: number;
    installments: number;
    cardBrand?: string | null;
    cardIssuerId?: string | null;
    mpPaymentMethodId?: string | null;
    idempotencyKey: string;
    expiresAt: Date | null;
  }>;
  now?: Date;
}

/**
 * Reserva a vaga atomicamente: trava a linha do lote com FOR UPDATE,
 * conta vagas pagas + reservas ainda válidas, valida que a soma das pernas
 * corresponde exatamente ao preço do lote no banco e grava pedido + pernas + reserva.
 */
export async function createOrderWithReservation(
  db: AppDatabase,
  input: CreateOrderWithReservationInput,
) {
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    const lockedBatches = await tx
      .select()
      .from(batches)
      .where(and(eq(batches.id, input.batchId), eq(batches.isActive, true)))
      .for("update");

    const batch = lockedBatches[0];
    if (!batch) {
      throw new BatchNotFoundError();
    }

    const legSum = input.legs.reduce((acc, leg) => acc + leg.amountCents, 0);
    if (legSum !== batch.priceCents) {
      throw new Error(
        `A soma das partes (${legSum}) não corresponde ao preço do lote (${batch.priceCents}).`,
      );
    }

    const occupiedResult = await tx
      .select({
        occupied: sql<number>`count(*)::int`,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.batchId, batch.id),
          or(
            eq(reservations.status, "confirmed"),
            and(
              eq(reservations.status, "active"),
              gt(reservations.expiresAt, now),
            ),
          ),
        ),
      );

    const occupied = Number(occupiedResult[0]?.occupied ?? 0);
    if (occupied >= batch.capacity) {
      throw new SoldOutError();
    }

    const chargedTotalCents = input.legs.reduce(
      (acc, leg) => acc + leg.chargedAmountCents,
      0,
    );

    const [order] = await tx
      .insert(orders)
      .values({
        externalReference: input.externalReference,
        batchId: batch.id,
        buyerName: input.buyerName,
        buyerEmail: input.buyerEmail,
        buyerDocument: input.buyerDocument,
        buyerDocumentType: input.buyerDocumentType,
        buyerPhone: input.buyerPhone,
        addressJson: input.addressJson,
        paymentMode: input.paymentMode,
        expectedTotalCents: batch.priceCents,
        chargedTotalCents,
        status: "pending",
        termsAcceptedAt: input.termsAcceptedAt,
        privacyAcceptedAt: input.privacyAcceptedAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [reservation] = await tx
      .insert(reservations)
      .values({
        orderId: order.id,
        batchId: batch.id,
        status: "active",
        expiresAt: input.reservationExpiresAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const createdLegs = [];
    for (const leg of input.legs) {
      const [createdLeg] = await tx
        .insert(paymentLegs)
        .values({
          orderId: order.id,
          method: leg.method,
          amountCents: leg.amountCents,
          chargedAmountCents: leg.chargedAmountCents,
          installments: leg.installments,
          cardBrand: leg.cardBrand ?? null,
          cardIssuerId: leg.cardIssuerId ?? null,
          mpPaymentMethodId: leg.mpPaymentMethodId ?? null,
          idempotencyKey: leg.idempotencyKey,
          status: "creating",
          expiresAt: leg.expiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      createdLegs.push(createdLeg);
    }

    return {
      batch,
      order,
      reservation,
      legs: createdLegs,
    };
  });
}
