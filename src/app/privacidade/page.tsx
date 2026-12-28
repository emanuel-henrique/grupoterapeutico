import Link from "next/link";
import { getOwnerConfig, groupConfig } from "@/config/group";

export const metadata = {
  title: `Política de Privacidade — ${groupConfig.name}`,
};

export default function PrivacidadePage() {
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
            LGPD — Lei nº 13.709/2018
          </p>
          <h1 className="font-serif text-3xl text-foreground sm:text-4xl">
            Política de Privacidade
          </h1>
          <p className="text-xs text-muted">
            Última atualização: versão inicial com dados marcados como [EXEMPLO]
            para preenchimento antes da publicação.
          </p>
        </header>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            1. Controladora e canal de contato
          </h2>
          <p>
            A controladora dos dados pessoais coletados neste checkout do grupo{" "}
            <strong>{groupConfig.name}</strong> é:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Responsável:</strong> {owner.name}
            </li>
            <li>
              <strong>CPF/CNPJ:</strong> {owner.document}
            </li>
            <li>
              <strong>Contato para assuntos de privacidade:</strong>{" "}
              {owner.email}
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            2. Dados coletados e finalidade
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Nome completo, e-mail e telefone:</strong> identificar a
              compradora, enviar comprovante, instruções e link de entrada no
              grupo, e prestar suporte.
            </li>
            <li>
              <strong>CPF ou CNPJ:</strong> exigido pelo Mercado Pago para
              emissão da cobrança (Pix, Cartão ou Boleto), prevenção a fraudes e
              cumprimento de obrigações fiscais.
            </li>
            <li>
              <strong>Endereço completo (apenas quando escolhido Boleto):</strong>{" "}
              exigido pelo regulamento bancário para registro do boleto.
            </li>
            <li>
              <strong>Dados de cartão de crédito:</strong> número do cartão,
              validade e CVV <strong>não passam nem são armazenados</strong> em
              nossos servidores. Esses campos são coletados diretamente nos
              campos seguros (iframes) do Mercado Pago, e nosso servidor recebe
              apenas um token temporário, bandeira, emissor e quantidade de
              parcelas.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            3. Base legal do tratamento
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Execução de contrato (art. 7º, V da LGPD):</strong>{" "}
              processar a inscrição, reservar a vaga, confirmar o pagamento e
              entregar o acesso ao grupo.
            </li>
            <li>
              <strong>Cumprimento de obrigação legal ou regulatória (art. 7º, II):</strong>{" "}
              guarda de registros financeiros/fiscais e emissão de boleto.
            </li>
            <li>
              <strong>Prevenção à fraude e legítimo interesse (art. 7º, IX e X):</strong>{" "}
              validação de identidade de pagamento e segurança das transações.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            4. Compartilhamento de dados
          </h2>
          <p>
            Compartilhamos dados apenas com operadores estritamente necessários
            ao funcionamento do serviço:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Mercado Pago:</strong> processamento de pagamentos e
              estornos.
            </li>
            <li>
              <strong>Resend:</strong> envio transacional do e-mail com link e
              instruções de acesso após a confirmação do pagamento.
            </li>
            <li>
              <strong>Neon (PostgreSQL) e Vercel:</strong> armazenamento seguro e
              hospedagem da aplicação.
            </li>
          </ul>
          <p>Não vendemos nem compartilhamos seus dados com terceiros para fins de marketing.</p>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            5. Prazo de guarda
          </h2>
          <p>{groupConfig.dataRetentionText}</p>
        </section>

        <section className="space-y-2 text-[15px] leading-relaxed text-foreground/90">
          <h2 className="font-serif text-xl text-foreground">
            6. Seus direitos como titular (art. 18 da LGPD)
          </h2>
          <p>
            Você pode solicitar a qualquer momento, pelo e-mail{" "}
            <strong>{owner.email}</strong>:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Confirmação da existência de tratamento e acesso aos seus dados;</li>
            <li>Correção de dados incompletos, inexatos ou desatualizados;</li>
            <li>
              Anonimização, bloqueio ou eliminação de dados desnecessários ou
              tratados em desconformidade;
            </li>
            <li>Portabilidade dos dados, quando aplicável;</li>
            <li>
              Informação sobre entidades públicas e privadas com as quais
              compartilhamos dados;
            </li>
            <li>Revogação do consentimento, quando essa for a base legal.</li>
          </ul>
        </section>

        <footer className="border-t border-border pt-4 text-xs text-muted">
          Consulte também os nossos{" "}
          <Link href="/termos" className="font-medium text-primary underline">
            Termos de Uso
          </Link>
          .
        </footer>
      </article>
    </main>
  );
}
