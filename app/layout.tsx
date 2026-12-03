import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PoolSignal — Solana Long-Tail Market Intelligence",
  description:
    "Discover. Analyze. Verify. Publish. Is a Solana token's rally backed by real liquidity? PoolSignal scores new pools on liquidity survival, market quality, and hype gap — grounded in CoinGecko data.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-bg font-sans text-text">
        <header className="border-b border-white/10 bg-surface">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded bg-primary font-mono text-sm font-bold text-bg">
                PS
              </span>
              <span>
                <span className="block text-base font-bold leading-none tracking-tight">PoolSignal</span>
                <span className="block text-[11px] text-muted">Discover. Analyze. Verify. Publish.</span>
              </span>
            </Link>
            <nav className="flex items-center gap-4 text-sm">
              <Link href="/" className="text-text hover:text-primary">
                Command Center
              </Link>
              <Link href="/discover" className="text-text hover:text-primary">
                Discover
              </Link>
              <Link href="/survival" className="text-text hover:text-primary">
                Survival
              </Link>
              <Link href="/research" className="text-text hover:text-primary">
                Research
              </Link>
              <Link href="/proof" className="text-text hover:text-primary">
                Proof
              </Link>
              <Link href="/pipeline" className="text-text hover:text-primary">
                Pipeline
              </Link>
              <Link
                href="/api/v1/system/health"
                className="rounded border border-white/15 px-2 py-1 font-mono text-xs text-muted hover:text-text"
              >
                API health
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <footer className="border-t border-white/10 py-4 text-center text-xs text-muted">
          Market data by CoinGecko. PoolSignal is market intelligence, not investment advice
          and not a trading bot. Scores are null when data is insufficient — never zero.
        </footer>
      </body>
    </html>
  );
}
