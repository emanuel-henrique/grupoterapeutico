import { groupConfig } from "@/config/group";
import type { AppDatabase } from "./types";
import { batches } from "./schema";

export async function seedSampleBatches(db: AppDatabase) {
  for (const batch of groupConfig.sampleBatches) {
    await db
      .insert(batches)
      .values({
        slug: batch.slug,
        name: batch.name,
        description: batch.description,
        priceCents: batch.priceCents,
        capacity: batch.capacity,
        sortOrder: batch.sortOrder,
        isActive: true,
      })
      .onConflictDoNothing({ target: batches.slug });
  }
}

// Execução direta via CLI (ex.: npx tsx src/db/seed.ts)
if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("seed.ts")
) {
  import("./index").then(async ({ getDb }) => {
    const db = getDb();
    await seedSampleBatches(db);
    console.log("Lotes de exemplo inseridos com sucesso.");
    process.exit(0);
  });
}
