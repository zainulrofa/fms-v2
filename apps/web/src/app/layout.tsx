import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "FMS v2 — Family Management System",
    template: "%s | FMS v2",
  },
  description:
    "FMS membantu keluarga mengelola kebutuhan rumah tangga, persediaan, dan arus kas dalam satu aplikasi.",
  applicationName: "FMS v2",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className="min-h-full antialiased" data-scroll-behavior="smooth">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
