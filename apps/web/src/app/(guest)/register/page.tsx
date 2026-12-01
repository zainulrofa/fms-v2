"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { browserAuthRequest } from "@/lib/api/browser";
import { ApiError } from "@/lib/api/errors";

type RegisterResponse = {
  user: {
    id: string;
    name: string;
    email: string;
  };
};

type FieldErrors = {
  name?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
};

type FieldName = keyof FieldErrors;
type TouchedFields = Record<FieldName, boolean>;

function validateName(value: string) {
  const name = value.trim();
  if (!name) return "Nama lengkap wajib diisi.";
  if (name.length > 100) return "Nama maksimal 100 karakter.";
  return undefined;
}

function validateEmail(value: string) {
  const email = value.trim();
  if (!email) return "Email wajib diisi.";
  if (email.length > 255) return "Email maksimal 255 karakter.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Format email tidak valid.";
  return undefined;
}

function validatePassword(value: string) {
  if (value.length < 8) return "Password minimal 8 karakter.";
  if (value.length > 128) return "Password maksimal 128 karakter.";
  return undefined;
}

function validateConfirmPassword(value: string, password: string) {
  if (!value) return "Konfirmasi password wajib diisi.";
  if (value !== password) return "Konfirmasi password belum sama.";
  return undefined;
}

function Reveal({ children }: { children: ReactNode }) {
  const elementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || !("IntersectionObserver" in window)) {
      element.classList.add("revealed");
      return;
    }

    element.classList.add("reveal-ready");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          element.classList.add("revealed");
          observer.unobserve(element);
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={elementRef} className="reveal">
      {children}
    </div>
  );
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`grid place-items-center rounded-[11px] bg-[#2563eb] text-white shadow-[0_10px_24px_-10px_rgba(37,99,235,0.8)] ${compact ? "size-9" : "size-10"}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none">
        <path
          d="M4 19V8.5L12 4l8 4.5V19"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M8 19v-6h8v6M9.5 9.5h5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

function VisibilityIcon({ visible }: { visible: boolean }) {
  return visible ? (
    <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true">
      <path
        d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5.2 0 8.7 4.3 9.5 6-.3.7-1.2 2-2.7 3.5M6.2 6.2C3.9 7.6 2.7 10 2.5 11c.8 1.7 4.3 6 9.5 6 1 0 1.9-.2 2.8-.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true">
      <path
        d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

export default function RegisterPage() {
  const router = useRouter();
  const submitLock = useRef(false);
  const focusInvalidRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [touched, setTouched] = useState<TouchedFields>({
    name: false,
    email: false,
    password: false,
    confirmPassword: false,
  });

  useEffect(() => {
    if (!success) return;

    const timeout = window.setTimeout(() => router.replace("/login"), 1100);
    return () => window.clearTimeout(timeout);
  }, [router, success]);

  useEffect(() => {
    if (!focusInvalidRef.current) return;
    focusInvalidRef.current = false;

    if (fieldErrors.name) {
      nameInputRef.current?.focus();
    } else if (fieldErrors.email) {
      emailInputRef.current?.focus();
    } else if (fieldErrors.password) {
      passwordInputRef.current?.focus();
    } else if (fieldErrors.confirmPassword) {
      confirmPasswordInputRef.current?.focus();
    }
  }, [fieldErrors]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLock.current || success) return;

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const nextErrors: FieldErrors = {
      name: validateName(name),
      email: validateEmail(email),
      password: validatePassword(password),
      confirmPassword: validateConfirmPassword(confirmPassword, password),
    };
    const hasErrors = Object.values(nextErrors).some(Boolean);

    setError("");
    setTouched({ name: true, email: true, password: true, confirmPassword: true });
    focusInvalidRef.current = hasErrors;
    setFieldErrors(nextErrors);
    if (hasErrors) return;

    submitLock.current = true;
    setIsSubmitting(true);

    try {
      const result = await browserAuthRequest<RegisterResponse>("register", {
        method: "POST",
        body: { name: trimmedName, email: trimmedEmail, password },
      });

      if (
        !result ||
        typeof result === "string" ||
        !result.user ||
        typeof result.user.id !== "string" ||
        typeof result.user.name !== "string" ||
        typeof result.user.email !== "string"
      ) {
        setError("Registrasi tidak dapat diproses saat ini. Silakan coba lagi.");
        submitLock.current = false;
        return;
      }

      setSuccess(true);
    } catch (caughtError) {
      submitLock.current = false;

      if (caughtError instanceof ApiError) {
        if (caughtError.status === 400 || caughtError.status === 422) {
          setError("Data registrasi tidak valid. Periksa kembali nama, email, dan password.");
        } else if (caughtError.status === 409) {
          setError("Email sudah terdaftar. Silakan masuk atau gunakan email lain.");
        } else if (caughtError.status === 429) {
          setError("Terlalu banyak permintaan. Coba kembali beberapa saat lagi.");
        } else if (caughtError.status !== undefined && caughtError.status >= 500 && caughtError.status <= 599) {
          setError("Layanan registrasi sementara tidak tersedia. Coba kembali beberapa saat lagi.");
        } else if (caughtError.kind === "network") {
          setError("Tidak dapat terhubung ke layanan. Periksa koneksi lalu coba lagi.");
        } else {
          setError("Registrasi tidak dapat diproses saat ini. Silakan coba lagi.");
        }
      } else {
        setError("Registrasi tidak dapat diproses saat ini. Silakan coba lagi.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const formDisabled = isSubmitting || success;

  return (
    <main className="min-h-dvh bg-background lg:grid lg:grid-cols-[1.08fr_0.92fr]">
      <a className="skip-link" href="#register-form">Lewati ke form daftar</a>
      <h1 className="sr-only">Daftar ke FMS</h1>
      <section className="relative hidden overflow-hidden bg-navy lg:flex lg:min-h-dvh lg:flex-col lg:justify-between">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(37,99,235,0.32),transparent_28%),radial-gradient(circle_at_78%_82%,rgba(20,184,166,0.12),transparent_24%)]" />
        <div className="relative px-12 pt-9 xl:px-16">
          <Link href="/" className="motion-interactive inline-flex min-h-11 items-center gap-2.5 text-white transition hover:opacity-90" aria-label="Kembali ke beranda FMS">
            <BrandMark />
            <span className="text-xl font-bold tracking-tight">FMS</span>
          </Link>
        </div>

        <div className="relative mx-auto w-full max-w-xl px-12 pb-14 xl:px-16">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#67e8f9]">Mulai dari satu langkah</p>
          <h2 className="mt-4 max-w-lg text-4xl font-bold leading-[1.12] tracking-tight text-white xl:text-[3.25rem]">
            Bangun kebiasaan rumah tangga yang lebih teratur.
          </h2>
          <p className="mt-5 max-w-md text-base leading-7 text-[#d3deef]">
            Buat akun FMS untuk mulai mengelola kebutuhan rumah, arus kas, dan persediaan keluarga dalam satu ruang.
          </p>

          <div className="mt-9 max-w-lg rounded-2xl border border-white/10 bg-white/[0.07] p-4 shadow-[0_24px_48px_-32px_rgba(0,0,0,0.7)] backdrop-blur-sm sm:p-5">
            <p className="text-[11px] font-medium text-[#b9c7df]">Dirancang untuk kebutuhan keluarga</p>
            <div className="mt-4 grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-white/10 bg-[#0b1c3b]/60 p-3">
                <span className="grid size-8 place-items-center rounded-lg bg-[#2563eb]/20 text-[#93c5fd]">
                  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true"><path d="M3.5 11.5 12 5l8.5 6.5M5.5 10v9h13v-9M9.5 19v-5h5v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
                <p className="mt-3 text-[10px] font-semibold leading-4 text-white">Household</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0b1c3b]/60 p-3">
                <span className="grid size-8 place-items-center rounded-lg bg-[#14b8a6]/15 text-[#5eead4]">
                  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true"><path d="M4 7h16v11H4zM4 10h16M7 14h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
                <p className="mt-3 text-[10px] font-semibold leading-4 text-white">Arus kas</p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0b1c3b]/60 p-3">
                <span className="grid size-8 place-items-center rounded-lg bg-[#fbbf24]/15 text-[#fcd34d]">
                  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden="true"><path d="m4 8 8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8M12 12v8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
                <p className="mt-3 text-[10px] font-semibold leading-4 text-white">Persediaan</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="flex min-h-dvh items-center justify-center px-5 py-8 sm:px-8 lg:px-10">
        <div className="w-full max-w-[480px]">
          <div className="mb-7 flex items-center justify-between lg:hidden">
            <Link href="/" className="motion-interactive inline-flex min-h-11 items-center gap-2.5 rounded-sm text-foreground hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4" aria-label="Kembali ke beranda FMS">
              <BrandMark compact />
              <span className="text-lg font-bold">FMS</span>
            </Link>
            <Link href="/" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-sm px-2 text-sm font-semibold text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4">
              Beranda
            </Link>
          </div>

          <Link href="/" className="motion-interactive mb-6 hidden min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-muted-foreground hover:-translate-x-0.5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 lg:inline-flex">
            <svg viewBox="0 0 20 20" className="size-4 rotate-180" fill="none" aria-hidden="true"><path d="M4 10h11M11 6l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Kembali ke beranda
          </Link>

          <Reveal>
            <Card className="border-border shadow-elevated">
              <CardHeader className="px-6 pt-6 sm:px-8 sm:pt-8">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#2563eb]">Bergabung dengan FMS</p>
                <CardTitle size="large" className="mt-2 text-foreground">Buat akun Anda</CardTitle>
                <CardDescription className="pt-1 text-muted-foreground">
                  Siapkan akun untuk mengelola kebutuhan keluarga dengan lebih teratur.
                </CardDescription>
              </CardHeader>

              <CardContent className="px-6 pb-6 sm:px-8 sm:pb-8">
                {error ? <Alert variant="destructive" className="mb-5" aria-live="polite">{error}</Alert> : null}
                {success ? (
                  <Alert variant="success" className="mb-5" role="status" aria-live="polite">
                    Akun berhasil dibuat. Mengarahkan Anda ke halaman masuk...
                  </Alert>
                ) : null}

                <form id="register-form" tabIndex={-1} className="space-y-4" onSubmit={handleSubmit} noValidate>
                  <div className="space-y-2">
                    <Label htmlFor="name">Nama lengkap</Label>
                    <Input
                      ref={nameInputRef}
                      id="name"
                      name="name"
                      type="text"
                      required
                      autoComplete="name"
                      placeholder="Nama Anda"
                      value={name}
                      maxLength={100}
                      disabled={formDisabled}
                      aria-invalid={Boolean(fieldErrors.name)}
                      aria-describedby={fieldErrors.name ? "name-error" : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setName(value);
                        if (touched.name) {
                          setFieldErrors((current) => ({ ...current, name: validateName(value) }));
                        }
                      }}
                      onBlur={(event) => {
                        setTouched((current) => ({ ...current, name: true }));
                        setFieldErrors((current) => ({ ...current, name: validateName(event.target.value) }));
                      }}
                    />
                    {fieldErrors.name ? <p id="name-error" aria-live="polite" className="text-sm text-destructive">{fieldErrors.name}</p> : null}
                  </div>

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
                      disabled={formDisabled}
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={fieldErrors.email ? "email-error" : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setEmail(value);
                        if (touched.email) {
                          setFieldErrors((current) => ({ ...current, email: validateEmail(value) }));
                        }
                      }}
                      onBlur={(event) => {
                        setTouched((current) => ({ ...current, email: true }));
                        setFieldErrors((current) => ({ ...current, email: validateEmail(event.target.value) }));
                      }}
                    />
                    {fieldErrors.email ? <p id="email-error" aria-live="polite" className="text-sm text-destructive">{fieldErrors.email}</p> : null}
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
                        autoComplete="new-password"
                        placeholder="Minimal 8 karakter"
                        value={password}
                        maxLength={128}
                        className="pr-12"
                        disabled={formDisabled}
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={fieldErrors.password ? "password-error" : "password-hint"}
                        onChange={(event) => {
                          const value = event.target.value;
                          setPassword(value);
                          setFieldErrors((current) => ({
                            ...current,
                            ...(touched.password ? { password: validatePassword(value) } : {}),
                            ...(touched.confirmPassword || confirmPassword
                              ? { confirmPassword: validateConfirmPassword(confirmPassword, value) }
                              : {}),
                          }));
                        }}
                        onBlur={(event) => {
                          setTouched((current) => ({ ...current, password: true }));
                          setFieldErrors((current) => ({
                            ...current,
                            password: validatePassword(event.target.value),
                          }));
                        }}
                      />
                      <button
                        type="button"
                        className="motion-interactive absolute inset-y-0 right-0 grid size-11 cursor-pointer place-items-center rounded-[var(--radius-control)] text-muted-foreground hover:bg-blue-50 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={formDisabled}
                        aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword((visible) => !visible)}
                      >
                        <VisibilityIcon visible={showPassword} />
                      </button>
                    </div>
                    {fieldErrors.password ? <p id="password-error" aria-live="polite" className="text-sm text-destructive">{fieldErrors.password}</p> : <p id="password-hint" className="text-sm text-muted-foreground">Gunakan 8 sampai 128 karakter.</p>}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="confirm-password">Konfirmasi password</Label>
                    <div className="relative">
                      <Input
                        ref={confirmPasswordInputRef}
                        id="confirm-password"
                        name="confirmPassword"
                        type={showConfirmPassword ? "text" : "password"}
                        required
                        autoComplete="new-password"
                        placeholder="Ulangi password"
                        value={confirmPassword}
                        maxLength={128}
                        className="pr-12"
                        disabled={formDisabled}
                        aria-invalid={Boolean(fieldErrors.confirmPassword)}
                        aria-describedby={fieldErrors.confirmPassword ? "confirm-password-error" : undefined}
                        onChange={(event) => {
                          const value = event.target.value;
                          setConfirmPassword(value);
                          if (touched.confirmPassword) {
                            setFieldErrors((current) => ({
                              ...current,
                              confirmPassword: validateConfirmPassword(value, password),
                            }));
                          }
                        }}
                        onBlur={(event) => {
                          setTouched((current) => ({ ...current, confirmPassword: true }));
                          setFieldErrors((current) => ({
                            ...current,
                            confirmPassword: validateConfirmPassword(event.target.value, password),
                          }));
                        }}
                      />
                      <button
                        type="button"
                        className="motion-interactive absolute inset-y-0 right-0 grid size-11 cursor-pointer place-items-center rounded-[var(--radius-control)] text-muted-foreground hover:bg-blue-50 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={formDisabled}
                        aria-label={showConfirmPassword ? "Sembunyikan konfirmasi password" : "Tampilkan konfirmasi password"}
                        aria-pressed={showConfirmPassword}
                        onClick={() => setShowConfirmPassword((visible) => !visible)}
                      >
                        <VisibilityIcon visible={showConfirmPassword} />
                      </button>
                    </div>
                    {fieldErrors.confirmPassword ? <p id="confirm-password-error" aria-live="polite" className="text-sm text-destructive">{fieldErrors.confirmPassword}</p> : null}
                  </div>

                  <Button
                    type="submit"
                    size="lg"
                    className="motion-interactive mt-2 w-full bg-[#2563eb] enabled:hover:-translate-y-0.5 enabled:hover:bg-[#1d4ed8] enabled:hover:shadow-[0_10px_22px_-12px_rgba(37,99,235,0.8)]"
                    disabled={formDisabled}
                  >
                    {isSubmitting ? <><Spinner size="sm" label="Sedang membuat akun" /><span>Sedang membuat akun...</span></> : success ? "Akun dibuat" : "Daftar"}
                  </Button>
                </form>

                <p className="mt-5 text-center text-sm text-[#64748b]">
                  Sudah punya akun?{" "}
                  <Link href="/login" className="inline-flex min-h-11 items-center justify-center rounded-sm px-2 font-semibold text-[#2563eb] underline-offset-4 transition hover:text-[#1d4ed8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb] focus-visible:ring-offset-2">
                    Masuk
                  </Link>
                </p>
              </CardContent>
            </Card>
          </Reveal>

          <p className="mt-4 text-center text-sm text-muted-foreground">
            Registrasi membuat akun baru dan tidak otomatis masuk ke FMS.
          </p>
        </div>
      </section>
    </main>
  );
}
