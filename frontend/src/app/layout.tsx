import type { Metadata } from "next";
import { Instrument_Sans, Instrument_Serif, Special_Gothic_Condensed_One } from "next/font/google";
import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { Web3Provider } from "@/providers/web3-provider";

import "./globals.css";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-instrument-sans",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-instrument-serif",
});

const specialGothic = Special_Gothic_Condensed_One({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
  adjustFontFallback: false,
  variable: "--font-special-gothic",
});

export const metadata: Metadata = {
  title: "Mandate",
  description: "Curated liquidity dashboard. Contract reads and transactions are not connected yet.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${instrumentSerif.variable} ${specialGothic.variable} h-full`}
    >
      <body className="min-h-full antialiased">
        <Web3Provider>
          <AppShell>{children}</AppShell>
        </Web3Provider>
      </body>
    </html>
  );
}
