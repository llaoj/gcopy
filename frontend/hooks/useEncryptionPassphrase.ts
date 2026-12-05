"use client";

import { useEffect, useState } from "react";
import { loadEncryptionPassphrase } from "@/lib/encryption-passphrase";

export default function useEncryptionPassphrase(userId?: string): string {
  const [passphrase, setPassphrase] = useState<string>(() =>
    loadEncryptionPassphrase(userId),
  );

  useEffect(() => {
    setPassphrase(loadEncryptionPassphrase(userId));
    if (!userId || typeof window === "undefined") {
      return;
    }

    const handleStorage = () => {
      setPassphrase(loadEncryptionPassphrase(userId));
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [userId]);

  return passphrase;
}
