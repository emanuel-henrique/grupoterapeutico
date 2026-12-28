import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/lib/auth";
import { groupConfig } from "@/config/group";

export const dynamic = "force-dynamic";

export default async function PainelLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; verify?: string }>;
}) {
  const session = await auth();
  if (session?.user?.email) {
    redirect("/painel");
  }

  const params = await searchParams;
  const hasError = Boolean(params.error);
  const sent = params.verify === "1";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <div className="card space-y-6 p-6 sm:p-8">
        <header className="space-y-1 text-center">
          <p className="text-xs font-semibold tracking-widest text-accent uppercase">
            {groupConfig.name}
          </p>
          <h1 className="font-serif text-2xl text-foreground">
            Painel da Responsável
          </h1>
          <p className="text-sm text-muted">
            Acesso restrito exclusivamente ao e-mail autorizado.
          </p>
        </header>

        {hasError && (
          <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-center text-sm text-danger">
            Acesso negado. Apenas o e-mail da responsável pode entrar neste
            painel.
          </div>
        )}

        {sent ? (
          <div className="rounded-xl border border-accent/30 bg-accent-soft p-4 text-center text-sm text-foreground">
            Enviamos um link de acesso para o e-mail autorizado. Verifique sua
            caixa de entrada.
          </div>
        ) : (
          <form
            action={async (formData) => {
              "use server";
              const email = String(formData.get("email") ?? "").trim();
              await signIn("resend", {
                email,
                redirectTo: "/painel",
              });
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="block text-sm font-medium text-foreground"
              >
                E-mail da responsável
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="seu@email.com.br"
                className="input"
              />
            </div>
            <button
              type="submit"
              className="btn-primary"
            >
              Enviar link de entrada
            </button>
          </form>
        )}

        <div className="text-center">
          <Link
            href="/"
            className="text-xs font-medium text-muted hover:text-primary hover:underline"
          >
            ← Voltar ao checkout
          </Link>
        </div>
      </div>
    </main>
  );
}
