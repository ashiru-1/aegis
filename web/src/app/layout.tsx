import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';
import { Navbar } from '@/components/Navbar';

const geist = Geist({
  subsets: ['latin'],
  variable: '--font-geist',
  display: 'swap',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'AEGIS — Hybrid Post-Quantum Smart Vault on X Layer',
  description:
    'Non-custodial smart vault on X Layer with per-tx ECDSA limits, instant Quantum Freeze, ML-DSA-65 authorization, and SLH-DSA-SHA2-128s cold recovery.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} dark`}>
      <body className="min-h-screen bg-[#09090B] text-[#FAFAFA] font-sans antialiased flex flex-col selection:bg-[#FAFAFA] selection:text-[#09090B]">
        <Providers>
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="no-print border-t border-[#232329] bg-[#09090B]">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 h-12 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#52525B]">
              <span>AEGIS · Non-custodial · Zero backend keys · Zero admin privileges</span>
              <span className="font-mono tabular-nums">
                ML-DSA-65 0x…0100 · SLH-DSA-SHA2-128s 0x…0101
              </span>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
