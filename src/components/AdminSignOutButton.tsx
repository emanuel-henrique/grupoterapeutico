"use client";

import { signOut } from "next-auth/react";

export function AdminSignOutButton() {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: "/painel/login" })}
      className="rounded-full border border-border bg-surface px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-surface-muted"
    >
      Sair
    </button>
  );
}
