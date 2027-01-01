'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import { parseKeystoreJson, type AegisKeystoreV1 } from '@/lib/keystore';
import { shortenHex } from '@/lib/chains';

interface KeystoreSignerBoxProps {
  expectedMlDsaPkHash?: string;
  passphrase: string;
  onPassphraseChange: (val: string) => void;
  keystore: AegisKeystoreV1 | null;
  onKeystoreLoaded: (ks: AegisKeystoreV1 | null) => void;
  title?: string;
}

export function KeystoreSignerBox({
  expectedMlDsaPkHash,
  passphrase,
  onPassphraseChange,
  keystore,
  onKeystoreLoaded,
  title = 'ML-DSA-65 Keystore (aegis-mldsa-keystore.json)',
}: KeystoreSignerBoxProps) {
  const [fileError, setFileError] = useState<string | null>(null);
  const [filename, setFilename] = useState<string | null>(null);

  const hashMatches =
    !expectedMlDsaPkHash ||
    !keystore ||
    keystore.publicKeyHash.toLowerCase() === expectedMlDsaPkHash.toLowerCase();

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseKeystoreJson(text, 'ML-DSA-65');
      setFilename(file.name);
      if (
        expectedMlDsaPkHash &&
        parsed.publicKeyHash.toLowerCase() !== expectedMlDsaPkHash.toLowerCase()
      ) {
        onKeystoreLoaded(null);
        setFileError(
          `Keystore mismatch: file publicKeyHash (${shortenHex(parsed.publicKeyHash)}) does not match onchain mlDsaPkHash (${shortenHex(expectedMlDsaPkHash)}). Refusing to decrypt.`,
        );
        return;
      }
      onKeystoreLoaded(parsed);
    } catch (err) {
      onKeystoreLoaded(null);
      setFilename(null);
      setFileError(err instanceof Error ? err.message : 'Failed to read keystore file.');
    }
  };

  return (
    <div className="space-y-3 border-t border-[#232329] pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#8E8E93]">{title}</span>
        {keystore && hashMatches && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#22C55E]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
            Hash match
          </span>
        )}
      </div>

      <label className="flex items-center justify-between gap-2 rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] px-3 py-2 text-xs text-[#FAFAFA] cursor-pointer transition-colors">
        <span className="font-mono truncate text-[11px] text-[#8E8E93]">
          {filename ? filename : 'Select aegis-mldsa-keystore.json'}
        </span>
        <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FAFAFA]">
          <Upload className="h-3.5 w-3.5 text-[#8E8E93]" />
          Browse
        </span>
        <input type="file" accept="application/json,.json" className="hidden" onChange={handleFile} />
      </label>

      {keystore && (
        <div className="text-[11px] font-mono tabular-nums text-[#52525B] break-all">
          pkHash <span className="text-[#8E8E93]">{keystore.publicKeyHash}</span>
        </div>
      )}

      {fileError && (
        <div className="border-l-2 border-[#EF4444] pl-3 py-1 text-xs text-[#EF4444]">
          {fileError}
        </div>
      )}

      <div>
        <label className="block text-[11px] text-[#8E8E93] mb-1">
          Passphrase (decrypted locally in memory only)
        </label>
        <input
          type="password"
          value={passphrase}
          onChange={(e) => onPassphraseChange(e.target.value)}
          placeholder="Enter keystore passphrase"
          autoComplete="off"
          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
        />
      </div>
    </div>
  );
}
