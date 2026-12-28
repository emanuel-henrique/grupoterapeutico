/**
 * Política de acesso ao painel administrativo.
 * Separada de `src/lib/auth.ts` para poder ser testada e reutilizada sem inicializar NextAuth.
 */
export function isAuthorizedAdminEmail(
  email: string | null | undefined,
  configuredAdminEmail: string | undefined = process.env.ADMIN_EMAIL,
): boolean {
  if (!email || !configuredAdminEmail) return false;
  return (
    email.trim().toLowerCase() === configuredAdminEmail.trim().toLowerCase()
  );
}
