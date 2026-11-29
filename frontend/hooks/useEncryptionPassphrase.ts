"use client";

import { useEffect, useState } from "react";
import {
  ENCRYPTION_PASSPHRASE_CHANGE_EVENT,
  loadEncryptionPassphrase,
} from "@/lib/encryption-passphrase";

export default function useEncryptionPassphrase(userId?: string): string {
  const [passphrase, setPassphrase] = useState<string>(() =>
    loadEncryptionPassphrase(userId),
  );

  useEffect(() => {
    setPassphrase(loadEncryptionPassphrase(userId));
    if (!userId || typeof window === "undefined") {
      return;
    }

    const handleRefresh = () => {
      setPassphrase(loadEncryptionPassphrase(userId));
    };

    window.addEventListener(ENCRYPTION_PASSPHRASE_CHANGE_EVENT, handleRefresh);
    window.addEventListener("storage", handleRefresh);
    return () => {
      window.removeEventListener(
        ENCRYPTION_PASSPHRASE_CHANGE_EVENT,
        handleRefresh,
      );
      window.removeEventListener("storage", handleRefresh);
    };
  }, [userId]);

  return passphrase;
}
