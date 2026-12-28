import Link from "next/link";
import { desc, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth, isAuthorizedAdminEmail } from "@/lib/auth";
import { getDb, isDatabaseConfigured } from "@/db";
import { orders, paymentLegs, reservations } from "@/db/schema";
import { listActiveBatchesWithAvailability } from "@/lib/reservations";
import { formatCentsBRL } from "@/lib/money";
import { maskDocument } from "@/lib/documents";
import { groupConfig } from "@/config/group";
import { AdminSignOutButton } from "@/components/AdminSignOutButton";

export const dynamic = "force-dynamic";

const ORDER_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  paid: { label: "Pago", cls: "bg-accent-soft text-accent" },
  partial: { label: "Parcial", cls: "bg-warning-soft text-warning" },
  pending: { label: "Pendente", cls: "bg-warning-soft text-warning" },
  failed: { label: "Recusado", cls: "bg-danger-soft text-danger" },
  expired: { label: "Expirado", cls: "bg-surface-muted text-muted" },
  cancelled: { label: "Cancelado", cls: "bg-surface-muted text-muted" },
  refunded: { label: "Estornado", cls: "bg-danger-soft text-danger" },
};

const METHOD_LABEL: Record<string, string> = {
  card: "Cartão",
  pix: "Pix",
  boleto: "Boleto",
  card_pix: "Cartão + Pix",
};

export default async function PainelPage() {
  const session = await auth();
  if (!session?.user?.email || !isAuthorizedAdminEmail(session.user.email)) {
    redirect("/painel/login");
  }

  if (!isDatabaseConfigured()) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="rounded-2xl border border-border bg-surface p-6">
          <h1 className="font-serif text-2xl">Painel — {groupConfig.name}</h1>
          <p className="mt-2 text-sm text-muted">
            Configure a variável <code>DATABASE_URL</code> para visualizar
            pedidos e vagas.
          </p>
        </div>
      </main>
    );
  }

  const db = getDb();
  const now = new Date();
  const batches = await listActiveBatchesWithAvailability(db, now);
  const allOrders = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(200);

  const orderIds = allOrders.map((o) => o.id);
  const allLegs =
    orderIds.length > 0
      ? await db
          .select()
          .from(paymentLegs)
          .where(inArray(paymentLegs.orderId, orderIds))
      : [];
  const allReservations =
    orderIds.length > 0
      ? await db
          .select()
          .from(reservations)
          .where(inArray(reservations.orderId, orderIds))
      : [];

  const legsByOrder = new Map<string, typeof allLegs>();
  for (const leg of allLegs) {
    const arr = legsByOrder.get(leg.orderId) ?? [];
    arr.push(leg);
    legsByOrder.set(leg.orderId, arr);
  }
  const resByOrder = new Map(allReservations.map((r) => [r.orderId, r]));
  const batchById = new Map(batches.map((b) => [b.id, b]));

  const paidOrders = allOrders.filter((o) => o.status === "paid");
  const pendingOrders = allOrders.filter(
    (o) => o.status === "pending" || o.status === "partial",
  );
  const totalRevenueCents = paidOrders.reduce(
    (acc, o) => acc + o.expectedTotalCents,
    0,
  );
  const totalSpotsAvailable = batches.reduce(
    (acc, b) => acc + b.availableSpots,
    0,
  );

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:space-y-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="text-xs font-semibold tracking-widest text-accent uppercase">
            {groupConfig.name}
          </p>
          <h1 className="font-serif text-2xl text-foreground sm:text-3xl">
            Painel de Pedidos
          </h1>
          <p className="text-xs text-muted">Conectada como {session.user.email}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="text-xs font-medium text-primary hover:underline"
          >
            Ver checkout
          </Link>
          <AdminSignOutButton />
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="card p-4 sm:p-5">
          <p className="text-xs font-medium text-muted">Confirmado</p>
          <p className="mt-1 font-serif text-xl text-foreground sm:text-2xl">
            {formatCentsBRL(totalRevenueCents)}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="text-xs font-medium text-muted">Pedidos pagos</p>
          <p className="mt-1 font-serif text-2xl text-accent">
            {paidOrders.length}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="text-xs font-medium text-muted">Pagamentos pendentes</p>
          <p className="mt-1 font-serif text-2xl text-warning">
            {pendingOrders.length}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="text-xs font-medium text-muted">Vagas restantes</p>
          <p className="mt-1 font-serif text-2xl text-foreground">
            {totalSpotsAvailable}
          </p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-serif text-xl text-foreground">Vagas por lote</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {batches.map((b) => (
            <div
              key={b.id}
              className="card p-4 sm:p-5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-foreground">{b.name}</h3>
                  <p className="text-sm text-muted">
                    {formatCentsBRL(b.priceCents)}
                  </p>
                </div>
                <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
                  {b.availableSpots} disponíveis
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>Pagas: {b.confirmedCount}</span>
                <span>Reservadas: {b.activeReservationsCount}</span>
                <span>Limite: {b.capacity}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-serif text-xl text-foreground">
          Pedidos recentes ({allOrders.length})
        </h2>
        <ul className="space-y-3 md:hidden">
          {allOrders.length === 0 && (
            <li className="card p-6 text-center text-sm text-muted">
              Nenhum pedido registrado ainda.
            </li>
          )}
          {allOrders.map((order) => {
            const badge = ORDER_STATUS_BADGE[order.status] ?? {
              label: order.status,
              cls: "bg-surface-muted text-muted",
            };
            const legs = legsByOrder.get(order.id) ?? [];
            const res = resByOrder.get(order.id);
            const batch = batchById.get(order.batchId);
            return (
              <li key={order.id} className="card space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {order.buyerName}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {order.buyerEmail}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <dt className="text-muted">Valor</dt>
                  <dd className="text-right font-semibold text-foreground">
                    {formatCentsBRL(order.expectedTotalCents)}
                  </dd>
                  <dt className="text-muted">Forma</dt>
                  <dd className="text-right">
                    {METHOD_LABEL[order.paymentMode] ?? order.paymentMode}
                  </dd>
                  <dt className="text-muted">Lote</dt>
                  <dd className="truncate text-right">{batch?.name ?? "—"}</dd>
                  <dt className="text-muted">Documento</dt>
                  <dd className="text-right">{maskDocument(order.buyerDocument)}</dd>
                  <dt className="text-muted">Acesso</dt>
                  <dd className={`text-right ${order.accessEmailSentAt ? "font-medium text-accent" : "text-muted"}`}>
                    {order.accessEmailSentAt ? "Enviado" : "Não enviado"}
                  </dd>
                </dl>
                {legs.length > 1 && (
                  <p className="text-[11px] text-muted">
                    {legs
                      .map(
                        (l) =>
                          `${METHOD_LABEL[l.method]} ${formatCentsBRL(l.amountCents)} (${l.status})`,
                      )
                      .join(" · ")}
                  </p>
                )}
                <p className="flex flex-wrap justify-between gap-2 border-t border-border pt-2 font-mono text-[11px] text-muted">
                  <span>{order.externalReference}</span>
                  <span>
                    {res?.status === "active"
                      ? `Reserva até ${new Date(res.expiresAt).toLocaleString("pt-BR")}`
                      : new Date(order.createdAt).toLocaleString("pt-BR")}
                  </span>
                </p>
              </li>
            );
          })}
        </ul>

        <div className="card hidden overflow-x-auto md:block">
          <table className="min-w-full divide-y divide-border text-left text-sm">
            <thead className="bg-surface-muted/60 text-xs font-semibold tracking-wider text-muted uppercase">
              <tr>
                <th className="px-4 py-3">Pedido</th>
                <th className="px-4 py-3">Compradora</th>
                <th className="px-4 py-3">Lote</th>
                <th className="px-4 py-3">Forma</th>
                <th className="px-4 py-3">Valor</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Acesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {allOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-sm text-muted"
                  >
                    Nenhum pedido registrado ainda.
                  </td>
                </tr>
              ) : (
                allOrders.map((order) => {
                  const badge = ORDER_STATUS_BADGE[order.status] ?? {
                    label: order.status,
                    cls: "bg-surface-muted text-muted",
                  };
                  const legs = legsByOrder.get(order.id) ?? [];
                  const res = resByOrder.get(order.id);
                  const batch = batchById.get(order.batchId);

                  return (
                    <tr key={order.id} className="align-top">
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                        <div>{order.externalReference}</div>
                        <div className="text-muted">
                          {new Date(order.createdAt).toLocaleString("pt-BR")}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">
                          {order.buyerName}
                        </div>
                        <div className="text-xs text-muted">
                          {order.buyerEmail}
                        </div>
                        <div className="text-xs text-muted">
                          {maskDocument(order.buyerDocument)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {batch?.name ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium">
                          {METHOD_LABEL[order.paymentMode] ?? order.paymentMode}
                        </div>
                        {legs.map((l) => (
                          <div key={l.id} className="text-muted">
                            {METHOD_LABEL[l.method]}:{" "}
                            {formatCentsBRL(l.amountCents)} ({l.status})
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                        {formatCentsBRL(order.expectedTotalCents)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {res?.status === "active" && (
                          <div className="mt-1 text-[11px] text-muted">
                            Até{" "}
                            {new Date(res.expiresAt).toLocaleString("pt-BR")}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {order.accessEmailSentAt ? (
                          <span className="text-accent font-medium">
                            Enviado
                          </span>
                        ) : (
                          <span className="text-muted">Não enviado</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
