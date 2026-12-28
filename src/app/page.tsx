import Image from "next/image";
import Link from "next/link";
import { groupConfig } from "@/config/group";
import { getDb, isDatabaseConfigured } from "@/db";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import {
  CheckoutForm,
  type CheckoutBatchItem,
} from "@/components/CheckoutForm";

export const dynamic = "force-dynamic";

async function loadBatchesForPage(): Promise<{
  batches: CheckoutBatchItem[];
  isPreviewMode: boolean;
}> {
  if (!isDatabaseConfigured()) {
    return {
      isPreviewMode: true,
      batches: groupConfig.sampleBatches.map((b, idx) => ({
        id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
        slug: b.slug,
        name: b.name,
        description: b.description,
        priceCents: b.priceCents,
        capacity: b.capacity,
        availableSpots: b.capacity,
      })),
    };
  }

  try {
    const db = getDb();
    const rows = await listActiveBatchesWithAvailability(db);
    return {
      isPreviewMode: !process.env.MERCADOPAGO_ACCESS_TOKEN?.trim(),
      batches: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description,
        priceCents: r.priceCents,
        capacity: r.capacity,
        availableSpots: r.availableSpots,
      })),
    };
  } catch (err) {
    console.error("[page] falha ao carregar lotes do banco:", err);
    return {
      isPreviewMode: true,
      batches: groupConfig.sampleBatches.map((b, idx) => ({
        id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
        slug: b.slug,
        name: b.name,
        description: b.description,
        priceCents: b.priceCents,
        capacity: b.capacity,
        availableSpots: b.capacity,
      })),
    };
  }
}

function Highlight({
  icon,
  children,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
        {icon}
      </span>
      <span className="pt-1 text-sm leading-relaxed text-foreground/85">
        {children}
      </span>
    </li>
  );
}

const iconProps = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export default async function HomePage() {
  const { batches, isPreviewMode } = await loadBatchesForPage();
  const mpPublicKey = process.env.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY ?? "";

  return (
    <div className="min-h-dvh">
      <main className="mx-auto w-full max-w-6xl px-4 pt-4 pb-10 sm:px-6 sm:pt-8 lg:px-8 lg:pt-12">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,540px)] lg:gap-10 xl:gap-14">
          {/* Apresentação: no topo no celular, fixa à esquerda no desktop */}
          <aside className="lg:sticky lg:top-10 lg:self-start">
            <div className="card overflow-hidden">
              <div className="relative aspect-[1200/630] w-full bg-surface-muted">
                <Image
                  src={groupConfig.coverImage}
                  alt={groupConfig.coverImageAlt}
                  fill
                  priority
                  sizes="(min-width: 1024px) 50vw, 100vw"
                  className="object-cover"
                  unoptimized
                />
              </div>
              <div className="space-y-3 p-5 sm:p-7">
                <p className="text-xs font-semibold tracking-[0.18em] text-accent uppercase">
                  Grupo terapêutico
                </p>
                <h1 className="font-serif text-3xl leading-tight text-foreground sm:text-4xl">
                  {groupConfig.name}
                </h1>
                <p className="text-[15px] leading-relaxed text-muted">
                  {groupConfig.shortDescription}
                </p>

                <ul className="hidden space-y-3 border-t border-border pt-5 sm:block">
                  <Highlight
                    icon={
                      <svg {...iconProps}>
                        <rect x="3" y="11" width="18" height="11" rx="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    }
                  >
                    Pagamento processado pelo Mercado Pago. Os dados do cartão
                    não passam pelo nosso servidor.
                  </Highlight>
                  <Highlight
                    icon={
                      <svg {...iconProps}>
                        <path d="M4 4h16v16H4z" />
                        <path d="m22 6-10 7L2 6" />
                      </svg>
                    }
                  >
                    O link de entrada no grupo chega no seu e-mail assim que o
                    pagamento for confirmado.
                  </Highlight>
                  <Highlight
                    icon={
                      <svg {...iconProps}>
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                    }
                  >
                    Vagas limitadas por lote. Sua vaga fica reservada enquanto o
                    Pix ou o boleto estiverem dentro do prazo.
                  </Highlight>
                </ul>
              </div>
            </div>
          </aside>

          <div className="min-w-0">
            <CheckoutForm
              batches={batches}
              mpPublicKey={mpPublicKey}
              maxInstallments={groupConfig.payments.maxInstallments}
              interestPayer={groupConfig.payments.interestPayer}
              refundSummary={groupConfig.refundPolicy.summary}
              boletoDays={groupConfig.payments.boletoExpirationDays}
              pixMinutes={groupConfig.payments.pixExpirationMinutes}
              isPreviewMode={isPreviewMode}
              showDevTools={process.env.NODE_ENV !== "production"}
            />
          </div>
        </div>

        <footer className="mt-12 border-t border-border pt-6 text-center text-xs text-muted">
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <Link href="/termos" className="py-1 hover:text-primary hover:underline">
              Termos de Uso
            </Link>
            <Link
              href="/privacidade"
              className="py-1 hover:text-primary hover:underline"
            >
              Privacidade (LGPD)
            </Link>
          </nav>
          <p className="mt-3">
            © {new Date().getFullYear()} {groupConfig.name}. Pagamentos
            processados com segurança pelo Mercado Pago.
          </p>
        </footer>
      </main>
    </div>
  );
}
