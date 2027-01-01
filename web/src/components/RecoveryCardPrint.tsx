'use client';

import { Printer } from 'lucide-react';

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
    <div className="print-only-card rounded-md border border-[#232329] bg-[#111113] p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-[#232329] pb-4">
        <div className="min-w-0 space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#8E8E93]">
            SLH-DSA-SHA2-128s Recovery Card · FIPS 205
          </div>
          <h3 className="text-sm font-semibold text-[#FAFAFA]">
            {vaultLabel || 'AEGIS Vault'} — X Layer ({chainId})
          </h3>
          <p className="text-[11px] font-mono tabular-nums text-[#52525B] break-all">
            slhDsaPk: <span className="text-[#8E8E93]">{slhDsaPk}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="no-print shrink-0 inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FAFAFA] transition-colors"
        >
          <Printer className="h-3.5 w-3.5 text-[#8E8E93]" />
          Print Card
        </button>
      </div>

      <div className="space-y-4">
        <div>
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="font-medium text-[#FAFAFA]">Part A — Words 01–18</span>
            <span className="font-mono text-[#52525B]">bytes 0..23 · BIP-39</span>
          </div>
          <ol className="grid grid-cols-3 border-t border-l border-[#232329]">
            {partA.map((word, idx) => (
              <li
                key={`a-${idx}`}
                className="flex items-center gap-2 border-r border-b border-[#232329] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums"
              >
                <span className="text-[#52525B] text-[10px] w-4">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span className="text-[#FAFAFA]">{word}</span>
              </li>
            ))}
          </ol>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="font-medium text-[#FAFAFA]">Part B — Words 19–36</span>
            <span className="font-mono text-[#52525B]">bytes 24..47 · BIP-39</span>
          </div>
          <ol className="grid grid-cols-3 border-t border-l border-[#232329]">
            {partB.map((word, idx) => (
              <li
                key={`b-${idx}`}
                className="flex items-center gap-2 border-r border-b border-[#232329] bg-[#09090B] px-2.5 py-2 text-xs font-mono tabular-nums"
              >
                <span className="text-[#52525B] text-[10px] w-4">{idx + 19}</span>
                <span className="text-[#FAFAFA]">{word}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="border-l-2 border-[#F59E0B] pl-3 py-0.5 text-[11px] text-[#8E8E93] leading-relaxed">
        Anyone holding all 36 words can rotate keys or withdraw funds directly via X Layer&apos;s
        SLH-DSA-SHA2-128s precompile. Store Part A and Part B offline in separate locations. Do not
        photograph or sync to cloud storage.
      </div>
    </div>
  );
}
