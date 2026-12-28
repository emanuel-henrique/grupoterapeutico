import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/db";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Banco de dados não configurado neste ambiente.", batches: [] },
      { status: 503 },
    );
  }

  try {
    const db = getDb();
    const batches = await listActiveBatchesWithAvailability(db);
    return NextResponse.json({ batches });
  } catch (err) {
    console.error("[api/batches] erro ao consultar lotes:", err);
    return NextResponse.json(
      { error: "Não foi possível carregar os lotes." },
      { status: 500 },
    );
  }
}
