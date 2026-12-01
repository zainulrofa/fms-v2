"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { browserAuthRequest } from "@/lib/api/browser";
import { ApiError } from "@/lib/api/errors";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";

type LoginResponse = {
  user: {
    id: string;
    name: string;
    email: string;
  };
};

type LoginField = "email" | "password";
type LoginFieldErrors = Partial<Record<LoginField, string>>;
type LoginTouched = Record<LoginField, boolean>;

function validateEmail(value: string) {
  const email = value.trim();
  if (!email) return "Email wajib diisi.";
  if (email.length > 255) return "Email maksimal 255 karakter.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Format email tidak valid.";
  return undefined;
}

function validatePassword(value: string) {
  if (!value) return "Password wajib diisi.";
  if (value.length > 128) return "Password maksimal 128 karakter.";
  return undefined;
}

export default function LoginPage() {
  const router = useRouter();
  const submitLock = useRef(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const focusInvalidRef = useRef(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const [fieldError, setFieldError] = useState<LoginFieldErrors>({});
  const [touched, setTouched] = useState<LoginTouched>({ email: false, password: false });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitLock.current || isSubmitting) return;

    const trimmedEmail = email.trim();
    const nextFieldError: LoginFieldErrors = {
      email: validateEmail(email),
      password: validatePassword(password),
    };

    setError("");
    setTouched({ email: true, password: true });
    focusInvalidRef.current = Boolean(nextFieldError.email || nextFieldError.password);
    setFieldError(nextFieldError);

    if (nextFieldError.email || nextFieldError.password) return;

    submitLock.current = true;
    setIsSubmitting(true);

    try {
      const result = await browserAuthRequest<LoginResponse>("login", {
        method: "POST",
        body: { email: trimmedEmail, password },
      });

      if (!result || typeof result === "string" || !result.user) {
        setError("Login tidak dapat diproses. Silakan coba lagi.");
        return;
      }

      router.refresh();
      router.replace("/");
    } catch (caughtError) {
      if (caughtError instanceof ApiError) {
        if (caughtError.status === 401) {
          setError("Email atau password salah.");
        } else if (caughtError.status === 400 || caughtError.status === 422) {
          setError("Email atau password tidak valid.");
        } else if (caughtError.status === 429) {
          setError("Terlalu banyak percobaan login. Coba kembali beberapa saat lagi.");
        } else if (caughtError.status !== undefined && caughtError.status >= 500 && caughtError.status <= 599) {
          setError("Layanan login sementara tidak tersedia. Coba kembali beberapa saat lagi.");
        } else if (caughtError.kind === "network") {
          setError("Tidak dapat terhubung ke layanan. Periksa koneksi lalu coba lagi.");
        } else {
          setError("Login tidak dapat diproses saat ini. Silakan coba lagi.");
        }
      } else {
        setError("Login tidak dapat diproses saat ini. Silakan coba lagi.");
      }
    } finally {
      submitLock.current = false;
      setIsSubmitting(false);
    }
  }

  useEffect(() => {
    if (!focusInvalidRef.current) return;
    focusInvalidRef.current = false;

    if (fieldError.email) {
      emailInputRef.current?.focus();
    } else if (fieldError.password) {
      passwordInputRef.current?.focus();
    }
  }, [fieldError]);

  return (
    <main className="min-h-dvh bg-background lg:grid lg:grid-cols-[1.08fr_0.92fr]">
      <a className="skip-link" href="#login-form">Lewati ke form masuk</a>
      <h1 className="sr-only">Masuk ke FMS</h1>
      <section className="relative hidden overflow-hidden bg-navy lg:flex lg:min-h-dvh lg:flex-col lg:justify-between">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(37,99,235,0.32),transparent_28%),radial-gradient(circle_at_78%_82%,rgba(20,184,166,0.12),transparent_24%)]" />
        <div className="relative px-12 pt-9 xl:px-16">
          <Link href="/" className="motion-interactive inline-flex min-h-11 items-center gap-2.5 text-white transition hover:opacity-90" aria-label="Kembali ke beranda FMS">
            <span className="grid size-10 place-items-center rounded-[11px] bg-[#2563eb] shadow-[0_10px_24px_-10px_rgba(37,99,235,0.9)]">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
                <path d="M4 19V8.5L12 4l8 4.5V19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M8 19v-6h8v6M9.5 9.5h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </span>
            <span className="text-xl font-bold tracking-tight">FMS</span>
          </Link>
        </div>

        <div className="relative mx-auto w-full max-w-xl px-12 pb-14 xl:px-16">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#67e8f9]">Family Management System</p>
          <h2 className="mt-4 max-w-lg text-4xl font-bold leading-[1.12] tracking-tight text-white xl:text-[3.25rem]">
            Rumah tangga teratur, keputusan lebih yakin.
          </h2>
          <p className="mt-5 max-w-md text-base leading-7 text-[#b9c7df]">
            Pantau keuangan dan kebutuhan keluarga dalam satu ruang kerja yang mudah dipahami.
          </p>

          <div className="mt-9 max-w-lg rounded-2xl border border-white/10 bg-white/[0.07] p-4 shadow-[0_24px_48px_-32px_rgba(0,0,0,0.7)] backdrop-blur-sm sm:p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-[#b9c7df]">Gambaran FMS</p>
                <p className="mt-1 text-sm font-semibold text-white">Keuangan & kebutuhan keluarga</p>
              </div>
              <span className="rounded-full border border-[#67e8f9]/20 bg-[#67e8f9]/10 px-2.5 py-1 text-[10px] font-semibold text-[#a5f3fc]">Satu ruang</span>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-[#0b1c3b]/60 p-3.5">
                <p className="text-[10px] font-medium text-[#b9c7df]">Arus kas</p>
                <div className="mt-3 flex h-9 items-end gap-1.5" aria-hidden="true">
                  {[38, 58, 45, 76, 62, 92, 70].map((height, index) => (
                    <span key={index} className="flex-1 rounded-t-sm bg-[#60a5fa]" style={{ height: `${height}%`, opacity: 0.48 + index * 0.07 }} />
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0b1c3b]/60 p-3.5">
                <p className="text-[10px] font-medium text-[#b9c7df]">Persediaan</p>
                <div className="mt-3 space-y-2.5" aria-hidden="true">
                  <div className="h-1.5 rounded-full bg-white/10"><div className="h-full w-[78%] rounded-full bg-[#2dd4bf]" /></div>
                  <div className="h-1.5 rounded-full bg-white/10"><div className="h-full w-[46%] rounded-full bg-[#60a5fa]" /></div>
                  <div className="h-1.5 rounded-full bg-white/10"><div className="h-full w-[24%] rounded-full bg-[#fbbf24]" /></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="flex min-h-dvh items-center justify-center px-5 py-8 sm:px-8 lg:px-10">
        <div className="w-full max-w-[440px]">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Link href="/" className="motion-interactive inline-flex min-h-11 items-center gap-2.5 rounded-sm text-foreground hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4" aria-label="Kembali ke beranda FMS">
              <span className="grid size-9 place-items-center rounded-[10px] bg-[#2563eb] text-white">
                <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
                  <path d="M4 19V8.5L12 4l8 4.5V19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M8 19v-6h8v6M9.5 9.5h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span className="text-lg font-bold">FMS</span>
            </Link>
            <Link href="/" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-sm px-2 text-sm font-semibold text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4">Beranda</Link>
          </div>

          <Link href="/" className="motion-interactive mb-7 hidden min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-muted-foreground hover:-translate-x-0.5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 lg:inline-flex">
            <svg viewBox="0 0 20 20" className="size-4 rotate-180" fill="none" aria-hidden="true"><path d="M4 10h11M11 6l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Kembali ke beranda
          </Link>

          <Card className="border-border shadow-elevated">
            <CardHeader className="px-6 pt-7 pb-6! sm:px-8">
              <CardTitle size="large" className="text-foreground">Masuk ke FMS</CardTitle>
              <CardDescription className="pt-1 text-muted-foreground">
                Masukkan email dan password Anda untuk melanjutkan.
              </CardDescription>
            </CardHeader>

            <CardContent className="px-6! pb-7! sm:px-8!">
              {error ? (
                <Alert variant="destructive" className="mb-5" aria-live="polite">
                  {error}
                </Alert>
              ) : null}

              <form id="login-form" tabIndex={-1} className="space-y-5" onSubmit={handleSubmit} noValidate>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    ref={emailInputRef}
                    id="email"
                    name="email"
                    type="email"
                    required
                    inputMode="email"
                    autoComplete="email"
                    placeholder="nama@contoh.com"
                    value={email}
                    maxLength={255}
                    disabled={isSubmitting}
                    aria-invalid={Boolean(fieldError.email)}
                    aria-describedby={fieldError.email ? "email-error" : undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      setEmail(value);
                      if (touched.email) {
                        setFieldError((current) => ({ ...current, email: validateEmail(value) }));
                      }
                    }}
                    onBlur={(event) => {
                      setTouched((current) => ({ ...current, email: true }));
                      setFieldError((current) => ({ ...current, email: validateEmail(event.target.value) }));
                    }}
                  />
                  {fieldError.email ? <p id="email-error" aria-live="polite" className="text-sm text-destructive">{fieldError.email}</p> : null}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Input
                      ref={passwordInputRef}
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      placeholder="Masukkan password"
                      value={password}
                      maxLength={128}
                      className="pr-12"
                      disabled={isSubmitting}
                      aria-invalid={Boolean(fieldError.password)}
                      aria-describedby={fieldError.password ? "password-error" : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setPassword(value);
                        if (touched.password) {
                          setFieldError((current) => ({ ...current, password: validatePassword(value) }));
                        }
                      }}
                      onBlur={(event) => {
                        setTouched((current) => ({ ...current, password: true }));
                        setFieldError((current) => ({ ...current, password: validatePassword(event.target.value) }));
                      }}
                    />
                    <button
                      type="button"
                      className="motion-interactive absolute inset-y-0 right-0 grid size-11 cursor-pointer place-items-center rounded-[var(--radius-control)] text-muted-foreground hover:bg-blue-50 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={isSubmitting}
                      aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((visible) => !visible)}
                    >
                      {showPassword ? (
                        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true">
                          <path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5.2 0 8.7 4.3 9.5 6-.3.7-1.2 2-2.7 3.5M6.2 6.2C3.9 7.6 2.7 10 2.5 11c.8 1.7 4.3 6 9.5 6 1 0 1.9-.2 2.8-.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true">
                          <path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                          <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.7" />
                        </svg>
                      )}
                    </button>
                  </div>
                  {fieldError.password ? <p id="password-error" aria-live="polite" className="text-sm text-destructive">{fieldError.password}</p> : null}
                </div>

                <Button type="submit" size="lg" className="motion-interactive w-full bg-[#2563eb] enabled:hover:-translate-y-0.5 enabled:hover:bg-[#1d4ed8] enabled:hover:shadow-[0_10px_22px_-12px_rgba(37,99,235,0.8)]" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <><Spinner size="sm" label="Sedang masuk" /><span>Sedang masuk...</span></>
                  ) : (
                    "Masuk"
                  )}
                </Button>
              </form>
              <p className="mt-6 border-t border-border pt-5 text-center text-base text-muted-foreground">
                Belum punya akun?{" "}
                <Link href="/register" className="inline-flex min-h-11 items-center justify-center rounded-sm px-2 font-bold text-primary underline-offset-4 hover:text-primary-hover hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  Daftar
                </Link>
              </p>
            </CardContent>
          </Card>

          <p className="mt-5 text-center text-sm text-muted-foreground">
            Akses terbatas untuk anggota household yang terotorisasi.
          </p>
        </div>
      </section>
    </main>
  );
}
