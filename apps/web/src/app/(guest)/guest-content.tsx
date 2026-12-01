import "server-only";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { verifyServerSession } from "../../lib/auth/verified-session";
import { SessionRefreshBoundary } from "../session-refresh-boundary";

export async function GuestContent({
  children,
}: Readonly<{ children: ReactNode }>) {
  const session = await verifyServerSession();

  if (session.status === "AUTHENTICATED") {
    redirect("/households");
  }

  if (session.status === "NEEDS_REFRESH") {
    return <SessionRefreshBoundary />;
  }

  if (session.status === "UNAVAILABLE") {
    return (
      <section
        role="alert"
        aria-labelledby="session-unavailable-title"
        className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-3 px-6 py-12"
      >
        <h1 id="session-unavailable-title" className="text-2xl font-bold text-foreground">
          Layanan sementara tidak tersedia
        </h1>
        <p className="text-base leading-7 text-muted-foreground">
          Kami belum dapat memverifikasi sesi Anda. Silakan coba kembali beberapa
          saat lagi.
        </p>
      </section>
    );
  }

  return children;
}