import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';
import { Navbar } from '@/components/Navbar';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'AEGIS — Hybrid Post-Quantum Smart Vault on X Layer',
  description:
    'Non-custodial smart vault combining daily ECDSA spending caps, instant Quantum Freeze, ML-DSA-65 (FIPS 204) authorization, and SLH-DSA-SHA2-128s (FIPS 205) cold recovery natively on X Layer.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-[#070a0f] text-[#e6ecf5] font-sans antialiased flex flex-col">
        <Providers>
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="no-print border-t border-[#1c2536] bg-[#070a0f]">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#8a99b3]">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                <span>AEGIS — Non-custodial. Zero backend key storage. Zero admin backdoors.</span>
              </div>
              <div className="font-mono text-[11px] text-[#64748b]">
                X Layer Native PQC: ML-DSA-65 (0x…0100) · SLH-DSA-SHA2-128s (0x…0101)
              </div>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
