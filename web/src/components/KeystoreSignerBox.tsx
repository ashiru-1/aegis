'use client';

import { useState } from 'react';
import { Upload, CheckCircle2, AlertCircle, Lock } from 'lucide-react';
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
          `Keystore mismatch! File publicKeyHash (${shortenHex(parsed.publicKeyHash)}) does not match this vault's onchain mlDsaPkHash (${shortenHex(expectedMlDsaPkHash)}). Refusing to decrypt.`,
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
    <div className="space-y-3 rounded-lg border border-[#1c2536] bg-[#070a0f] p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#cbd5e1]">{title}</span>
        {keystore && hashMatches && (
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            publicKeyHash verified
          </span>
        )}
      </div>

      <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c3a52] hover:border-emerald-500/50 bg-[#0c1119] px-4 py-3 text-xs text-[#8a99b3] hover:text-white cursor-pointer transition-colors">
        <Upload className="h-4 w-4 text-emerald-400" />
        <span>{filename ? `Loaded: ${filename}` : 'Choose aegis-mldsa-keystore.json'}</span>
        <input type="file" accept="application/json,.json" className="hidden" onChange={handleFile} />
      </label>

      {keystore && (
        <div className="text-[11px] font-mono text-[#8a99b3] break-all">
          pkHash: <span className="text-emerald-300">{keystore.publicKeyHash}</span>
        </div>
      )}

      {fileError && (
        <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{fileError}</span>
        </div>
      )}

      <div>
        <label className="flex items-center gap-1.5 text-[11px] text-[#8a99b3] mb-1">
          <Lock className="h-3 w-3" />
          Keystore Passphrase (decrypted locally in RAM only)
        </label>
        <input
          type="password"
          value={passphrase}
          onChange={(e) => onPassphraseChange(e.target.value)}
          placeholder="Enter passphrase to unlock ML-DSA-65 seed"
          autoComplete="off"
          className="w-full rounded-lg border border-[#1c2536] bg-[#0c1119] px-3 py-2 text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
        />
      </div>
    </div>
  );
}
