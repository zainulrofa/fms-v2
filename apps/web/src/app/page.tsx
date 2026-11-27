"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

const sectionLinks = [
  { href: "#fitur", target: "fitur", label: "Fitur" },
  { href: "#manfaat", target: "manfaat", label: "Manfaat" },
  { href: "#tentang", target: "tentang", label: "Tentang" },
];

function SmartHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const updateHeader = () => setScrolled(window.scrollY > 12);
    updateHeader();
    window.addEventListener("scroll", updateHeader, { passive: true });
    return () => window.removeEventListener("scroll", updateHeader);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuOpen]);

  function closeMenuAt(target: string) {
    setMenuOpen(false);
    window.requestAnimationFrame(() => {
      document.getElementById(target)?.focus({ preventScroll: true });
    });
  }

  return (
    <header
      className={`sticky top-0 z-50 border-b transition-[background-color,border-color,box-shadow,backdrop-filter] duration-[var(--motion-standard)] ${
        scrolled
          ? "border-border/90 bg-white/95 shadow-[0_8px_24px_-18px_rgba(15,23,42,0.35)] backdrop-blur-xl"
          : "border-border/80 bg-white/95 backdrop-blur-md"
      }`}
    >
      <nav className="mx-auto flex h-[var(--header-height)] max-w-7xl items-center justify-between gap-3 px-5 sm:px-8 lg:px-10" aria-label="Navigasi utama">
        <Brand />
        <div className="hidden items-center gap-8 md:flex">
          {sectionLinks.map((item) => (
            <a key={item.target} href={item.href} className={`inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 ${item.target === "fitur" ? "min-w-11 justify-center" : ""}`}>
              {item.label}
            </a>
          ))}
        </div>
        <div className="hidden items-center gap-3 md:flex">
          <Link href="/login" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] px-4 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
            Masuk
          </Link>
          <Link href="/register" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] bg-primary px-5 text-sm font-bold text-white shadow-sm hover:-translate-y-0.5 hover:bg-primary-hover hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
            Daftar
          </Link>
        </div>
        <div className="flex items-center gap-2 md:hidden">
          <Link href="/register" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] bg-primary px-4 text-sm font-bold text-white shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
            Daftar
          </Link>
          <button
            ref={menuButtonRef}
            type="button"
            className="motion-interactive inline-grid size-11 cursor-pointer place-items-center rounded-[var(--radius-control)] border border-border bg-white text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            aria-label={menuOpen ? "Tutup navigasi" : "Buka navigasi"}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? (
              <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>
      </nav>
      <div
        id="mobile-navigation"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        className={`absolute inset-x-0 top-full origin-top border-t border-border bg-white shadow-lg transition-[opacity,transform,visibility] duration-[var(--motion-standard)] ease-out md:hidden ${menuOpen ? "visible translate-y-0 opacity-100" : "invisible -translate-y-2 opacity-0"}`}
      >
        <nav aria-label="Navigasi seluler" className="mx-auto grid max-w-7xl gap-1 px-5 py-3 sm:px-8">
          {sectionLinks.map((item) => (
            <a
              key={item.target}
              href={item.href}
              className="rounded-lg px-3 py-3 text-base font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={() => closeMenuAt(item.target)}
            >
              {item.label}
            </a>
          ))}
          <div className="mt-1 grid grid-cols-2 gap-2 border-t border-border pt-3">
            <Link href="/login" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] border border-border bg-white px-4 text-sm font-bold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              Masuk
            </Link>
            <Link href="/register" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-[var(--radius-control)] bg-primary px-4 text-sm font-bold text-white hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              Daftar
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}

function Reveal({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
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
      { threshold: 0.12, rootMargin: "0px 0px -48px" },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={elementRef}
      className={`reveal ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

function Brand({ inverted = false }: { inverted?: boolean }) {
  return (
      <Link href="/" className="inline-flex min-h-11 items-center gap-2.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4" aria-label="FMS — beranda">
      <span className="grid size-10 place-items-center rounded-[12px] bg-primary shadow-[0_8px_20px_-8px_rgba(37,99,235,0.65)]">
        <svg viewBox="0 0 24 24" className="size-5 text-white" fill="none" aria-hidden="true">
          <path d="M4 19V8.5L12 4l8 4.5V19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8 19v-6h8v6M9.5 9.5h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
      <span className={`text-lg font-bold tracking-tight ${inverted ? "text-white" : "text-[#0f172a]"}`}>FMS</span>
    </Link>
  );
}

function ArrowIcon({ direction = "right" }: { direction?: "right" | "down" }) {
  return (
    <svg viewBox="0 0 20 20" className={`size-4 ${direction === "down" ? "rotate-90" : ""}`} fill="none" aria-hidden="true">
      <path d="M4 10h11M11 6l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const benefits = [
  {
    title: "Ruang keluarga teratur",
    description: "Kelola household, anggota, dan peran dalam satu ruang yang jelas.",
    icon: (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
        <path d="M3.5 11.5 12 5l8.5 6.5M5.5 10v9h13v-9M9.5 19v-5h5v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    title: "Arus kas mudah dipantau",
    description: "Catat pemasukan dan pengeluaran agar keputusan keluarga lebih terukur.",
    icon: (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
        <path d="M4 7h16v11H4zM4 10h16M7 14h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    title: "Persediaan tetap terkendali",
    description: "Kelola barang kebutuhan rumah tangga beserta transaksi stoknya.",
    icon: (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
        <path d="m4 8 8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8M12 12v8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    title: "Peringatan stok penting",
    description: "Kenali kebutuhan yang menipis sebelum benar-benar habis.",
    icon: (
      <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden="true">
        <path d="M12 3 2.8 19h18.4L12 3Zm0 6v4.5M12 17h.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
];

export default function Home() {
  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <a className="skip-link" href="#main-content">Lewati ke konten utama</a>
      <SmartHeader />

      <main id="main-content" tabIndex={-1}>
        <section className="relative isolate">
          <div className="absolute inset-x-0 top-0 -z-10 h-[520px] bg-[radial-gradient(circle_at_78%_10%,rgba(37,99,235,0.10),transparent_32%),linear-gradient(to_bottom,#ffffff_0%,#f8fafc_100%)]" />
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[0.92fr_1.08fr] lg:px-10 lg:py-24">
            <Reveal className="max-w-xl">
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#dbe7f5] bg-white px-3 py-1.5 text-xs font-semibold text-[#315a92] shadow-sm">
                <span className="size-1.5 rounded-full bg-[#14b8a6]" />
                Keuangan keluarga, lebih terarah
              </div>
              <h1 className="max-w-[680px] text-[2.65rem] font-bold leading-[1.05] tracking-[-0.04em] text-[#0b1736] sm:text-5xl lg:text-[3.6rem]">
                Kelola keuangan dan kebutuhan keluarga dalam satu tempat.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
                FMS membantu keluarga memahami arus kas, mengatur persediaan, dan menjaga kebutuhan rumah tangga tetap terkontrol.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Link href="/register" className="motion-interactive inline-flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-primary px-6 text-base font-bold text-white shadow-[0_10px_24px_-10px_rgba(37,99,235,0.65)] hover:-translate-y-0.5 hover:bg-primary-hover hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  Daftar
                  <ArrowIcon />
                </Link>
                <Link href="/login" className="motion-interactive inline-flex min-h-12 items-center justify-center rounded-[var(--radius-control)] border border-border bg-white px-6 text-base font-semibold text-foreground shadow-sm hover:-translate-y-0.5 hover:bg-muted hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  Masuk
                </Link>
                <a href="#manfaat" className="motion-interactive inline-flex min-h-11 items-center justify-center rounded-md px-3 text-sm font-bold text-primary hover:bg-blue-50 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
                  Pelajari FMS
                  <ArrowIcon direction="down" />
                </a>
              </div>
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-2"><span className="text-[#14b8a6]" aria-hidden="true">✓</span> Terpusat</span>
                <span className="inline-flex items-center gap-2"><span className="text-teal" aria-hidden="true">✓</span> Akses khusus anggota keluarga</span>
                <span className="inline-flex items-center gap-2"><span className="text-[#14b8a6]" aria-hidden="true">✓</span> Mudah dipantau</span>
              </div>
            </Reveal>

            <Reveal className="relative lg:pl-3" delay={140}>
              <div className="absolute -right-16 -top-10 size-48 rounded-full bg-[#14b8a6]/[0.07] blur-3xl" />
              <div className="relative overflow-hidden rounded-2xl border border-[#dfe7f1] bg-white shadow-[0_24px_60px_-24px_rgba(15,23,42,0.28)]">
                <div className="flex h-12 items-center justify-between border-b border-[#edf2f7] px-4 sm:px-5">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-[#f87171]" />
                    <span className="size-2.5 rounded-full bg-[#fbbf24]" />
                    <span className="size-2.5 rounded-full bg-[#34d399]" />
                  </div>
                  <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Ilustrasi dashboard</span>
                </div>
                <div className="p-4 sm:p-5">
                  <div className="mb-5 flex items-end justify-between">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Ringkasan keluarga</p>
                      <p className="mt-1 text-lg font-bold text-[#0f172a]">Nov 2026</p>
                    </div>
                    <span className="rounded-md border border-[#dfe7f1] px-2.5 py-1.5 text-xs font-semibold text-[#475569]">Rumah Utama</span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-[#e7edf5] bg-[#fafcff] p-3.5 sm:p-4">
                      <p className="text-xs font-medium text-muted-foreground">Pemasukan</p>
                      <p className="mt-2 text-base font-bold text-[#0f172a] sm:text-lg">Rp 12,4 jt</p>
                      <p className="mt-1 text-xs font-semibold text-[#166534]">Naik 8% dari bulan lalu</p>
                    </div>
                    <div className="rounded-xl border border-[#e7edf5] bg-[#fafcff] p-3.5 sm:p-4">
                      <p className="text-xs font-medium text-muted-foreground">Pengeluaran</p>
                      <p className="mt-2 text-base font-bold text-[#0f172a] sm:text-lg">Rp 8,1 jt</p>
                      <p className="mt-1 text-xs font-semibold text-[#92400e]">65% dari anggaran</p>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-[1.25fr_0.75fr]">
                    <div className="rounded-xl border border-[#e7edf5] p-4">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-[#334155]">Aktivitas arus kas</p>
                        <span className="text-xs font-medium text-muted-foreground">6 minggu</span>
                      </div>
                      <div className="mt-5 flex h-28 items-end gap-2 sm:gap-3" role="img" aria-label="Ilustrasi tren arus kas selama enam minggu">
                        {[42, 58, 47, 72, 61, 84, 68, 78].map((height, index) => (
                          <div key={index} className="flex h-full flex-1 items-end rounded-t-sm bg-[#edf4ff]">
                            <div className="w-full rounded-t-sm bg-[#2563eb]" style={{ height: `${height}%`, opacity: 0.58 + index * 0.045 }} />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#e7edf5] p-4" role="img" aria-label="Ringkasan stok: 18 aman, 3 menipis, dan 1 habis">
                      <p className="text-xs font-semibold text-[#334155]">Kebutuhan stok</p>
                      <div className="mt-4 space-y-3">
                        <div>
                          <div className="flex justify-between text-xs"><span className="font-medium">Aman</span><span>18</span></div>
                          <div className="mt-1 h-1.5 rounded-full bg-[#edf2f7]"><div className="h-full w-[78%] rounded-full bg-[#14b8a6]" /></div>
                        </div>
                        <div>
                          <div className="flex justify-between text-xs"><span className="font-medium text-[#92400e]">Menipis</span><span>3</span></div>
                          <div className="mt-1 h-1.5 rounded-full bg-[#edf2f7]"><div className="h-full w-[28%] rounded-full bg-[#f59e0b]" /></div>
                        </div>
                        <div>
                          <div className="flex justify-between text-xs"><span className="font-medium">Habis</span><span>1</span></div>
                          <div className="mt-1 h-1.5 rounded-full bg-[#edf2f7]"><div className="h-full w-[10%] rounded-full bg-[#dc2626]" /></div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#fde68a] bg-[#fffbeb] px-3.5 py-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#fef3c7] text-[#b45309]">
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true"><path d="M12 3 2.8 19h18.4L12 3Zm0 6v4.5M12 17h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#92400e]">3 kebutuhan stok menipis</p>
                      <p className="mt-0.5 text-xs leading-5 text-[#78350f]">Berikutnya: beras, sabun cuci, minyak goreng</p>
                    </div>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="manfaat" tabIndex={-1} className="anchor-target section-space border-y border-border bg-white">
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <Reveal className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#2563eb]">Mengelola kebutuhan rumah</p>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#0f172a] sm:text-4xl">Satu ruang untuk informasi keluarga yang penting.</h2>
              <p className="mt-4 text-base leading-7 text-muted-foreground">FMS menyederhanakan pekerjaan rumah tanpa memisahkan informasi keuangan dan persediaan.</p>
            </Reveal>

            <div id="fitur" tabIndex={-1} className="anchor-target mt-10 grid gap-3 sm:grid-cols-2 lg:mt-12 lg:grid-cols-4">
              {benefits.map((benefit, index) => (
                <Reveal key={benefit.title} delay={index * 90} className="h-full">
                <article className="h-full rounded-[var(--radius)] border border-border bg-white p-6 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-elevated sm:p-7">
                  <span className="grid size-10 place-items-center rounded-lg border border-[#dbe7f5] bg-[#eff6ff] text-[#2563eb]">
                    {benefit.icon}
                  </span>
                  <h3 className="mt-5 text-base font-bold text-[#1e293b]">{benefit.title}</h3>
                  <p className="mt-2 text-base leading-6 text-muted-foreground">{benefit.description}</p>
                </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section id="tentang" tabIndex={-1} className="anchor-target section-space">
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-10">
            <Reveal className="relative overflow-hidden rounded-[1.5rem] bg-navy px-6 py-10 shadow-elevated sm:px-10 sm:py-12 lg:flex lg:items-center lg:justify-between lg:px-14">
              <div className="absolute right-0 top-0 size-64 rounded-full bg-[#2563eb]/20 blur-3xl" />
              <div className="relative max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#67e8f9]">Mulai dengan teratur</p>
                <h2 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">Siapkan rumah tangga Anda untuk keputusan yang lebih baik.</h2>
              </div>
              <Link href="/register" className="motion-interactive relative mt-7 inline-flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-white px-6 text-base font-bold text-navy shadow-sm hover:-translate-y-0.5 hover:bg-muted hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-navy lg:mt-0">
                Buat akun FMS
                <ArrowIcon />
              </Link>
            </Reveal>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-8 sm:px-8 md:flex-row md:items-center md:justify-between lg:px-10">
          <div>
            <Brand />
            <p className="mt-3 max-w-md text-base text-muted-foreground">Satu ruang untuk mengelola kebutuhan rumah, arus kas, dan persediaan keluarga.</p>
          </div>
          <p className="text-sm text-muted-foreground">© 2026 FMS · Family Management System</p>
        </div>
      </footer>
    </div>
  );
}
