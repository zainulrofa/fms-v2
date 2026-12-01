import { Suspense, type ReactNode } from "react";
import { GuestContent } from "./guest-content";

function SessionCheckFallback() {
  return (
    <p role="status" className="mx-auto max-w-xl px-5 py-12 text-muted-foreground sm:px-8">
      Memverifikasi sesi…
    </p>
  );
}

export default function GuestLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <Suspense fallback={<SessionCheckFallback />}>
      <GuestContent>{children}</GuestContent>
    </Suspense>
  );
}
