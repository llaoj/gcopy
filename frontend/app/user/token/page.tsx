"use client";

import {
  Suspense,
  ClipboardEvent,
  FormEvent,
  useEffect,
  useState,
} from "react";
import {
  ArrowPathIcon,
  CheckIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  EyeSlashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import AuthCard from "@/components/auth-card";
import {
  generateEncryptionPassphrase,
  loadEncryptionPassphrase,
  parseKeyFromUrlHash,
} from "@/lib/encryption-passphrase";
import { parseLoginPayload } from "@/lib/login-payload";
import { getScanLoginPath } from "@/lib/navigation";

function PassphraseField({
  enabled,
  value,
  revealing,
  onToggleEnabled,
  onChange,
  onToggleReveal,
  onRegenerate,
}: {
  enabled: boolean;
  value: string;
  revealing: boolean;
  onToggleEnabled: (next: boolean) => void;
  onChange: (next: string) => void;
  onToggleReveal: () => void;
  onRegenerate: () => void;
}) {
  const t = useTranslations("TokenLogin");

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 cursor-pointer self-start select-none">
        <input
          type="checkbox"
          className="checkbox checkbox-sm checkbox-primary"
          checked={enabled}
          onChange={(event) => onToggleEnabled(event.target.checked)}
        />
        <span className="text-sm opacity-80">{t("passphraseLabel")}</span>
      </label>
      {enabled && (
        <div className="flex flex-col gap-1.5">
          <div className="join w-full">
            <div className="relative flex-1 min-w-0 join-item">
              <input
                type={revealing ? "text" : "password"}
                className="input input-bordered w-full rounded-r-none pr-9 text-base md:text-sm font-mono placeholder:font-sans placeholder:text-sm focus:z-10 focus:outline-offset-0"
                placeholder={t("passphrasePlaceholder")}
                value={value}
                onChange={(event) => onChange(event.target.value)}
              />
              {value && (
                <button
                  type="button"
                  title={t("clearPassphrase")}
                  aria-label={t("clearPassphrase")}
                  className="btn btn-ghost btn-circle btn-xs absolute right-2 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100"
                  onClick={() => onChange("")}
                >
                  <XMarkIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              className="btn join-item w-12 px-0 border border-base-content/20 bg-base-100 hover:bg-base-200 hover:border-base-content/30"
              title={revealing ? t("hidePassphrase") : t("showPassphrase")}
              aria-label={revealing ? t("hidePassphrase") : t("showPassphrase")}
              onClick={onToggleReveal}
            >
              {revealing ? (
                <EyeSlashIcon className="h-4 w-4" />
              ) : (
                <EyeIcon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              className="btn join-item w-12 px-0 border border-base-content/20 bg-base-100 hover:bg-base-200 hover:border-base-content/30"
              title={t("regeneratePassphrase")}
              aria-label={t("regeneratePassphrase")}
              onClick={onRegenerate}
            >
              <ArrowPathIcon className="h-4 w-4" />
            </button>
          </div>
          <p className="text-xs opacity-60">{t("passphraseHint")}</p>
        </div>
      )}
    </div>
  );
}

function TokenLoginForm() {
  const searchParams = useSearchParams();
  const tokenParam = searchParams.get("token");
  const [showVerifyForm, setShowVerifyForm] = useState<boolean>(!!tokenParam);
  const [generating, setGenerating] = useState<boolean>(false);
  const [generatedToken, setGeneratedToken] = useState<string>("");
  const [inputToken, setInputToken] = useState<string>(tokenParam || "");
  const [encryptionEnabled, setEncryptionEnabled] = useState<boolean>(false);
  const [inputPassphrase, setInputPassphrase] = useState<string>("");
  const [revealingPassphrase, setRevealingPassphrase] =
    useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const t = useTranslations("TokenLogin");
  const router = useRouter();

  useEffect(() => {
    const hashKey =
      typeof window !== "undefined"
        ? parseKeyFromUrlHash(window.location.hash)
        : "";

    if (hashKey) {
      setInputPassphrase(hashKey);
      setEncryptionEnabled(true);
    } else if (tokenParam) {
      const saved = loadEncryptionPassphrase(tokenParam);
      setInputPassphrase(saved);
      setEncryptionEnabled(saved.length > 0);
    }

    if (tokenParam) {
      setShowVerifyForm(true);
      setInputToken(tokenParam);
    }
  }, [tokenParam]);

  const handleToggleEncryption = (enabled: boolean) => {
    setEncryptionEnabled(enabled);
    if (!enabled) {
      setInputPassphrase("");
      setRevealingPassphrase(false);
      return;
    }
    if (!inputPassphrase && (generatedToken || tokenParam)) {
      setInputPassphrase(generateEncryptionPassphrase());
      setRevealingPassphrase(true);
    }
  };

  const handleRegeneratePassphrase = () => {
    setEncryptionEnabled(true);
    setInputPassphrase(generateEncryptionPassphrase());
    setRevealingPassphrase(true);
  };

  const handleTokenPaste = (
    event: ClipboardEvent<HTMLInputElement>,
    clearError: () => void,
  ) => {
    const pasted = event.clipboardData.getData("text");
    const payload = parseLoginPayload(pasted);
    if (!payload) {
      return;
    }
    event.preventDefault();
    setInputToken(payload.token);
    if (payload.passphrase) {
      setInputPassphrase(payload.passphrase);
      setEncryptionEnabled(true);
    }
    clearError();
  };

  const handleBack = () => {
    if (tokenParam) {
      router.push(`/`);
      return;
    }
    if (showVerifyForm) {
      setShowVerifyForm(false);
      setEncryptionEnabled(false);
      setInputPassphrase("");
      setRevealingPassphrase(false);
    } else if (generatedToken) {
      setGeneratedToken("");
      setEncryptionEnabled(false);
      setInputPassphrase("");
      setRevealingPassphrase(false);
      setCopied(false);
    } else {
      router.push(`/`);
    }
  };

  return (
    <AuthCard title={t("title")} onBack={handleBack}>
      {({ submitting, errorMessage, setErrorMessage, submitLogin }) => {
        const handleGenerateToken = async () => {
          setGenerating(true);
          setErrorMessage("");

          try {
            const response = await fetch("/api/v1/user/token/generate", {
              headers: {
                accept: "application/json",
                "content-type": "application/json",
              },
              method: "POST",
            });

            if (response.status == 200) {
              const data = await response.json();
              setGeneratedToken(data.userId);
              setEncryptionEnabled(false);
              setInputPassphrase("");
              setRevealingPassphrase(false);
              setGenerating(false);
              return;
            }
          } catch {
            // Fall through to error message below
          }

          setErrorMessage(t("generateFailed"));
          setGenerating(false);
        };

        const submitWithValidation = async (
          token: string,
          options?: { skipVerify?: boolean },
        ) => {
          if (encryptionEnabled && !inputPassphrase.trim()) {
            setErrorMessage(t("passphraseRequired"));
            return;
          }
          await submitLogin(
            token,
            encryptionEnabled ? inputPassphrase : "",
            options,
          );
        };

        const handleVerifySubmit = async (event: FormEvent) => {
          event.preventDefault();
          await submitWithValidation(inputToken);
        };

        if (showVerifyForm) {
          return (
            <form onSubmit={handleVerifySubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <p className="text-sm opacity-70">{t("verifySubTitle")}</p>
                <input
                  name="token"
                  type="text"
                  placeholder={t("placeholder")}
                  className="input input-bordered input-lg w-full text-center text-2xl font-mono font-semibold tracking-wider"
                  maxLength={8}
                  value={inputToken}
                  onChange={(e) => setInputToken(e.target.value)}
                  onPaste={(event) =>
                    handleTokenPaste(event, () => setErrorMessage(""))
                  }
                  autoFocus={!tokenParam}
                />
                <p className="text-xs opacity-60">{t("caseSensitive")}</p>
              </div>

              <PassphraseField
                enabled={encryptionEnabled}
                value={inputPassphrase}
                revealing={revealingPassphrase}
                onToggleEnabled={(enabled) => {
                  handleToggleEncryption(enabled);
                  setErrorMessage("");
                }}
                onChange={(next) => {
                  setInputPassphrase(next);
                  if (errorMessage) setErrorMessage("");
                }}
                onToggleReveal={() => setRevealingPassphrase((prev) => !prev)}
                onRegenerate={() => {
                  handleRegeneratePassphrase();
                  setErrorMessage("");
                }}
              />

              {errorMessage && (
                <p className="text-sm text-error">{errorMessage}</p>
              )}

              <div className="card-actions justify-end">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                >
                  {t("startUsing")}
                </button>
              </div>
            </form>
          );
        }

        return (
          <div className="flex flex-col gap-4">
            {!generatedToken ? (
              <>
                <p className="text-sm opacity-70">{t("generateSubTitle")}</p>

                <div className="flex gap-3">
                  <button
                    type="button"
                    className="btn btn-primary btn-lg flex-1"
                    disabled={generating || submitting}
                    onClick={handleGenerateToken}
                  >
                    {t("generateButton")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-primary btn-lg flex-1"
                    disabled={generating || submitting}
                    onClick={() => {
                      setShowVerifyForm(true);
                      setErrorMessage("");
                    }}
                  >
                    {t("verifyTitle")}
                  </button>
                </div>

                {errorMessage && (
                  <p className="text-sm text-error">{errorMessage}</p>
                )}

                <div className="text-center pt-1">
                  <Link
                    href={getScanLoginPath()}
                    className="link link-hover text-sm opacity-70 hover:opacity-100"
                  >
                    {t("scanQrButton")}
                  </Link>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm opacity-70">{t("yourToken")}</p>
                  <div className="join w-full">
                    <input
                      type="text"
                      readOnly
                      value={generatedToken}
                      className="input input-bordered input-lg join-item flex-1 min-w-0 text-center text-2xl font-mono font-semibold tracking-wider focus:z-10 focus:outline-offset-0"
                    />
                    <button
                      type="button"
                      className="btn btn-lg join-item w-16 px-0 border border-base-content/20 bg-base-100 hover:bg-base-200 hover:border-base-content/30"
                      onClick={() => {
                        navigator.clipboard.writeText(generatedToken);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                    >
                      {copied ? (
                        <CheckIcon className="h-6 w-6 text-success" />
                      ) : (
                        <DocumentDuplicateIcon className="h-6 w-6" />
                      )}
                    </button>
                  </div>
                  <p className="text-xs opacity-60">{t("caseSensitive")}</p>
                </div>

                <PassphraseField
                  enabled={encryptionEnabled}
                  value={inputPassphrase}
                  revealing={revealingPassphrase}
                  onToggleEnabled={(enabled) => {
                    handleToggleEncryption(enabled);
                    setErrorMessage("");
                  }}
                  onChange={(next) => {
                    setInputPassphrase(next);
                    if (errorMessage) setErrorMessage("");
                  }}
                  onToggleReveal={() => setRevealingPassphrase((prev) => !prev)}
                  onRegenerate={() => {
                    handleRegeneratePassphrase();
                    setErrorMessage("");
                  }}
                />

                {errorMessage && (
                  <p className="text-sm text-error">{errorMessage}</p>
                )}

                <div className="card-actions justify-end">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={submitting}
                    onClick={() =>
                      void submitWithValidation(generatedToken, {
                        skipVerify: true,
                      })
                    }
                  >
                    {t("startUsing")}
                  </button>
                </div>
              </>
            )}
          </div>
        );
      }}
    </AuthCard>
  );
}

export default function TokenLogin() {
  return (
    <Suspense>
      <TokenLoginForm />
    </Suspense>
  );
}
