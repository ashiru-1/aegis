'use client';

import { ShieldAlert, Printer } from 'lucide-react';

interface RecoveryCardPrintProps {
  vaultLabel: string;
  slhDsaPk: string;
  partA: string[];
  partB: string[];
  chainId: number;
}

export function RecoveryCardPrint({
  vaultLabel,
  slhDsaPk,
  partA,
  partB,
  chainId,
}: RecoveryCardPrintProps) {
  return (
    <div className="print-only-card rounded-xl border border-[#243044] bg-[#0c1119] p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#1c2536] pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-widest text-amber-400">
            AEGIS Cold Recovery Card · SLH-DSA-SHA2-128s (FIPS 205)
          </div>
          <h3 className="text-base font-semibold text-white mt-0.5">
            {vaultLabel || 'Untitled AEGIS Vault'} — X Layer ({chainId})
          </h3>
          <p className="text-[11px] font-mono text-[#8a99b3] mt-1 break-all">
            slhDsaPk: {slhDsaPk}
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="no-print shrink-0 inline-flex items-center gap-2 rounded-lg border border-[#243044] bg-[#111824] hover:border-amber-500/40 px-3.5 py-2 text-xs font-medium text-white transition-colors"
        >
          <Printer className="h-3.5 w-3.5 text-amber-400" />
          Print / Save Offline Recovery Card
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-4">
          <div className="text-xs font-semibold text-amber-300 mb-3">
            Part A — Words 1 to 18 <span className="font-mono font-normal text-[#8a99b3]">(Bytes 0..23 + BIP-39 checksum)</span>
          </div>
          <ol className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {partA.map((word, idx) => (
              <li
                key={`a-${idx}`}
                className="flex items-center gap-2 rounded border border-[#1c2536] bg-[#0c1119] px-2.5 py-1.5 text-xs font-mono"
              >
                <span className="text-[#64748b] w-5 text-right">{idx + 1}.</span>
                <span className="text-white">{word}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-4">
          <div className="text-xs font-semibold text-amber-300 mb-3">
            Part B — Words 19 to 36 <span className="font-mono font-normal text-[#8a99b3]">(Bytes 24..47 + BIP-39 checksum)</span>
          </div>
          <ol className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {partB.map((word, idx) => (
              <li
                key={`b-${idx}`}
                className="flex items-center gap-2 rounded border border-[#1c2536] bg-[#0c1119] px-2.5 py-1.5 text-xs font-mono"
              >
                <span className="text-[#64748b] w-5 text-right">{idx + 19}.</span>
                <span className="text-white">{word}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-200/90">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
        <p>
          Anyone with all 36 words can rotate your vault keys or withdraw funds directly via X Layer’s SLH-DSA-SHA2-128s
          precompile. Store Part A and Part B offline (ideally in separate physical locations). Never photograph, cloud-sync,
          or paste into untrusted websites.
        </p>
      </div>
    </div>
  );
}
