import { useCallback, useEffect, useRef, useState } from "react";
import { LockClosedIcon } from "@heroicons/react/16/solid";
import { QRCodeSVG } from "qrcode.react";
import useAuth from "@/lib/auth";
import { loadAuthToken } from "@/lib/auth-token";
import useEncryptionPassphrase from "@/hooks/useEncryptionPassphrase";
import { buildKeyUrlHash } from "@/lib/encryption-passphrase";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { getLoginPath, redirectToLogin } from "@/lib/navigation";

export default function Avatar() {
  const t = useTranslations("Avatar");
  const [loggingOut, setLoggingOut] = useState(false);
  const [copied, setCopied] = useState<"link" | "token" | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const { isLoading, userId, logout } = useAuth();
  const encryptionPassphrase = useEncryptionPassphrase(userId);
  const encryptionEnabled = encryptionPassphrase.length > 0;
  const hasLocalToken = Boolean(loadAuthToken());

  const showCopied = useCallback((target: "link" | "token") => {
    setCopied(target);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => setCopied(null), 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  if (isLoading) {
    return null;
  }

  const displayText = userId || "";
  const initials = displayText.substring(0, 2).toUpperCase();

  const getQRCodeUrl = () => {
    if (!userId) {
      return "";
    }

    const baseUrl = window.location.origin;
    const encodedUserId = encodeURIComponent(userId);
    const keyHash = buildKeyUrlHash(encryptionPassphrase);
    return `${baseUrl}${getLoginPath()}?token=${encodedUserId}${keyHash}`;
  };

  const qrCodeUrl = getQRCodeUrl();

  const handleConfigureEncryption = () => {
    if (!userId) {
      return;
    }
    router.push(`${getLoginPath()}?token=${encodeURIComponent(userId)}`);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    await logout();
    redirectToLogin(router);
  };

  const handleCopyLink = async () => {
    if (!qrCodeUrl) return;
    try {
      await navigator.clipboard.writeText(qrCodeUrl);
      showCopied("link");
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  const handleCopyToken = async () => {
    if (!userId) return;
    try {
      await navigator.clipboard.writeText(userId);
      showCopied("token");
    } catch (err) {
      console.error("Failed to copy token:", err);
    }
  };

  return (
    <div className="dropdown dropdown-end">
      <div
        tabIndex={0}
        role="button"
        className="btn btn-ghost btn-circle avatar placeholder relative"
      >
        <div className="w-8 rounded-full bg-neutral text-neutral-content">
          <span className="text-xs">{initials}</span>
        </div>
        {encryptionEnabled && (
          <span
            title={t("encryptionEnabledBadge")}
            aria-label={t("encryptionEnabledBadge")}
            className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-success text-white ring-2 ring-base-100"
          >
            <LockClosedIcon className="h-2.5 w-2.5 -translate-y-[0.5px]" />
          </span>
        )}
      </div>
      <ul
        tabIndex={0}
        className="mt-3 z-20 p-2 shadow-lg border border-base-300 menu menu-sm dropdown-content bg-base-100 rounded-box min-w-48 max-w-60"
      >
        {qrCodeUrl && (
          <>
            <li className="flex flex-col btn-disabled">
              <div className="text-xs pb-0">{t("scanQRLogin")}</div>
              <QRCodeSVG
                value={qrCodeUrl}
                size={160}
                level="M"
                className="pt-0"
              />
            </li>
            <li>
              <button
                type="button"
                className="flex w-full items-center gap-2 text-left"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCopyLink();
                }}
              >
                <span className="min-w-0 flex-1 truncate">{t("copyLink")}</span>
                <span className="w-14 shrink-0 text-right text-success">
                  {copied === "link" ? t("copied") : ""}
                </span>
              </button>
            </li>
            <div className="my-1 border-t border-base-300" role="separator" />
          </>
        )}
        <li>
          <button
            type="button"
            className="flex w-full items-center gap-2 text-left font-mono"
            onClick={(e) => {
              e.stopPropagation();
              handleCopyToken();
            }}
          >
            <span className="min-w-0 flex-1 truncate">{displayText}</span>
            <span className="w-14 shrink-0 text-right font-sans text-success">
              {copied === "token" ? t("copied") : ""}
            </span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 text-left"
            onClick={handleConfigureEncryption}
          >
            <span className="truncate">{t("encryption")}</span>
            <span
              className={`shrink-0 text-xs ${
                encryptionEnabled ? "text-success font-medium" : "opacity-50"
              }`}
            >
              {encryptionEnabled ? t("encryptionOn") : t("encryptionOff")}
            </span>
          </button>
        </li>
        {hasLocalToken && (
          <>
            <div className="my-1 border-t border-base-300" role="separator" />
            <li>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
              >
                {t("logout")}
              </button>
            </li>
          </>
        )}
      </ul>
    </div>
  );
}
