import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Manrope, MuseoModerno } from "next/font/google";

import { Providers } from "./providers";
import "./globals.css";

// MuseoModerno is the wordmark only; Manrope is the interface; JetBrains Mono is for times and masked numbers.
const museo = MuseoModerno({ subsets: ["latin"], weight: ["500"], variable: "--font-museo" });
const manrope = Manrope({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-manrope" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: { default: "Forté", template: "%s · Forté" },
  description: "Payroll you can understand. Sandbox: no real money moves.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${museo.variable} ${manrope.variable} ${mono.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
