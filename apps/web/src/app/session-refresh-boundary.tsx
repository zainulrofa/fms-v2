"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "../lib/api/errors";
import { browserAuthRequest } from "../lib/api/browser";

let inFlightRefresh: Promise<void> | null = null;

function refreshSessionOnce(): Promise<void> {
  if (!inFlightRefresh) {
    inFlightRefresh = browserAuthRequest<{ refreshed: boolean }>("refresh", {
      method: "POST",
    })
      .then(() => undefined)
      .finally(() => {
        inFlightRefresh = null;
      });
  }

  return inFlightRefresh;
}

export function SessionRefreshBoundary() {
  const router = useRouter();
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);

  const handleFailure = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        router.replace("/login");
        return;
      }

      setPending(false);
      setFailed(true);
    },
    [router],
  );

  const restoreSession = useCallback(async () => {
    setPending(true);
    setFailed(false);

    try {
      await refreshSessionOnce();
      router.refresh();
    } catch (error) {
      handleFailure(error);
    }
  }, [handleFailure, router]);

  useEffect(() => {
    let active = true;

    refreshSessionOnce()
      .then(() => {
        if (active) router.refresh();
      })
      .catch((error: unknown) => {
        if (active) handleFailure(error);
      });

    return () => {
      active = false;
    };
  }, [handleFailure, router]);

  if (pending && !failed) {
    return (
      <section
        role="status"
        aria-live="polite"
        className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-3 px-6 py-12 text-center"
      >
        <p className="text-base font-medium text-foreground">
          Memulihkan sesi Anda…
        </p>
        <p className="text-sm text-muted-foreground">Mohon tunggu sebentar.</p>
      </section>
    );
  }

  return (
    <section
      role="alert"
      className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-3 px-6 py-12 text-center"
    >
      <h1 className="text-2xl font-bold text-foreground">
        Sesi belum dapat dipulihkan
      </h1>
      <p className="text-base leading-7 text-muted-foreground">
        Periksa koneksi Anda, lalu coba kembali. Jika sesi telah berakhir,
        silakan masuk kembali.
      </p>
      <button
        type="button"
        onClick={restoreSession}
        disabled={pending}
        className="rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Memulihkan…" : "Coba lagi"}
      </button>
    </section>
  );
}
