import NextAuth from "next-auth";
import Resend from "next-auth/providers/resend";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  accounts,
  sessions,
  users,
  verificationTokens,
} from "@/db/schema";
import { groupConfig } from "@/config/group";
import { isAuthorizedAdminEmail } from "@/lib/auth-policy";

export { isAuthorizedAdminEmail };

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const dbReady = isDatabaseConfigured();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL ||
    `${groupConfig.name} <onboarding@resend.dev>`;

  return {
    adapter: dbReady
      ? DrizzleAdapter(getDb(), {
          usersTable: users,
          accountsTable: accounts,
          sessionsTable: sessions,
          verificationTokensTable: verificationTokens,
        })
      : undefined,
    providers: [
      Resend({
        apiKey: process.env.RESEND_API_KEY || "re_placeholder_disabled",
        from: fromEmail,
      }),
    ],
    pages: {
      signIn: "/painel/login",
      error: "/painel/login",
    },
    callbacks: {
      async signIn({ user }) {
        return isAuthorizedAdminEmail(user?.email);
      },
      async session({ session, user }) {
        if (session.user && user?.email) {
          session.user.email = user.email;
        }
        return session;
      },
    },
    session: {
      strategy: dbReady ? "database" : "jwt",
    },
    trustHost: true,
  };
});
