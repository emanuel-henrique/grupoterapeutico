import Link from "next/link";
import { getOwnerConfig, groupConfig } from "@/config/group";

export const metadata = {
  title: `Termos de Uso — ${groupConfig.name}`,
};

export default function TermosPage() {
  const owner = getOwnerConfig();

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-12">
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
        >
          ← Voltar ao checkout
        </Link>
      </div>

      <article className="card space-y-7 p-5 sm:p-10">
        <header className="space-y-2 border-b border-border pb-4">
          <p className="text-xs font-semibold tracking-widest text-accent uppercase">
            {groupConfig.name}
          </p>
          <h1 className="font-serif text-3xl text-foreground sm:text-4xl">Termos de Uso</h1>
          <p className="text-xs text-muted">
            Última atualização: versão inicial com dados marcados como [EXEMPLO]
            para preenchimento antes da publicação.
          </p>
        </header>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            1. Identificação da responsável
          </h2>
          <p>
            O grupo <strong>{groupConfig.name}</strong> é oferecido e
            administrado por:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Responsável:</strong> {owner.name}
            </li>
            <li>
              <strong>CPF/CNPJ:</strong> {owner.document}
            </li>
            <li>
              <strong>E-mail de contato:</strong> {owner.email}
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            2. Objeto e reserva de vagas
          </h2>
          <p>
            Este checkout destina-se à inscrição no grupo{" "}
            <strong>{groupConfig.name}</strong>, conforme o lote selecionado e
            respectivo limite de vagas.
          </p>
          <p>
            Ao iniciar um pagamento, a vaga é reservada temporariamente até o
            vencimento daquele meio de pagamento (Pix ou Boleto) ou conclusão do
            processamento do cartão. Caso o pagamento não seja confirmado dentro
            do prazo, a reserva expira automaticamente e a vaga retorna ao lote.
          </p>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            3. Pagamento e liberação do acesso
          </h2>
          <p>
            Os pagamentos são processados pelo <strong>Mercado Pago</strong> nas
            modalidades Cartão de Crédito, Pix, Boleto Bancário e Cartão + Pix.
          </p>
          <p>
            Na modalidade <strong>Cartão + Pix</strong>, a inscrição somente é
            confirmada quando <strong>ambas</strong> as parcelas forem
            aprovadas. Se uma das partes for recusada ou expirar, a outra parte
            é cancelada ou estornada automaticamente.
          </p>
          <p>
            O link e as instruções de entrada no grupo são enviados
            exclusivamente por e-mail após a confirmação integral do pagamento.
          </p>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            4. Política de cancelamento e reembolso
          </h2>
          <p>{groupConfig.refundPolicy.summary}</p>
          <ul className="list-disc space-y-1 pl-5">
            {groupConfig.refundPolicy.details.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>
            Para solicitar cancelamento ou tirar dúvidas, entre em contato pelo
            e-mail <strong>{owner.email}</strong>.
          </p>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            5. Conduta no grupo
          </h2>
          <p>
            Ao ingressar no grupo, a participante compromete-se a respeitar a
            privacidade, o sigilo das partilhas e o ambiente acolhedor das
            demais integrantes. O link de entrada é pessoal e intransferível.
          </p>
        </section>

        <footer className="border-t border-border pt-4 text-xs text-muted">
          Consulte também a nossa{" "}
          <Link href="/privacidade" className="font-medium text-primary underline">
            Política de Privacidade (LGPD)
          </Link>
          .
        </footer>
      </article>
    </main>
  );
}
