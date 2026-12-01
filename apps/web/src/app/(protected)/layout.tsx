import { Suspense, type ReactNode } from "react";
import { ProtectedContent } from "./protected-content";

function SessionCheckFallback() {
  return (
    <p role="status" className="mx-auto max-w-5xl px-5 py-12 text-muted-foreground sm:px-8">
      Memverifikasi sesi…
    </p>
  );
}

export default function ProtectedLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <Suspense fallback={<SessionCheckFallback />}>
      <ProtectedContent>{children}</ProtectedContent>
    </Suspense>
  );
}
