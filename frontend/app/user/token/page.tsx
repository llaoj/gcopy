"use client";

import { Suspense, FormEvent, useEffect, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  CheckIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  EyeSlashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import Logo from "@/components/logo";
import useAuth from "@/lib/auth";
import { isValidTokenFormat } from "@/lib/auth-token";
import {
  generateEncryptionPassphrase,
  loadEncryptionPassphrase,
  parseKeyFromUrlHash,
  saveEncryptionPassphrase,
} from "@/lib/encryption-passphrase";

function PassphraseField({
  value,
  revealing,
  onChange,
  onToggleReveal,
  onRegenerate,
}: {
  value: string;
  revealing: boolean;
  onChange: (next: string) => void;
  onToggleReveal: () => void;
  onRegenerate: () => void;
}) {
  const t = useTranslations("TokenLogin");

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm opacity-70">{t("passphraseLabel")}</p>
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
  );
}

function TokenLoginForm() {
  const searchParams = useSearchParams();
  const tokenParam = searchParams.get("token");
  const [showVerifyForm, setShowVerifyForm] = useState<boolean>(!!tokenParam);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [generatedToken, setGeneratedToken] = useState<string>("");
  const [inputToken, setInputToken] = useState<string>(tokenParam || "");
  const [inputPassphrase, setInputPassphrase] = useState<string>("");
  const [revealingPassphrase, setRevealingPassphrase] =
    useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState("");
  const t = useTranslations("TokenLogin");
  const router = useRouter();
  const { login } = useAuth();

  useEffect(() => {
    const hashKey =
      typeof window !== "undefined"
        ? parseKeyFromUrlHash(window.location.hash)
        : "";

    if (hashKey) {
      setInputPassphrase(hashKey);
    } else if (tokenParam) {
      setInputPassphrase(loadEncryptionPassphrase(tokenParam));
    }

    if (tokenParam) {
      setShowVerifyForm(true);
      setInputToken(tokenParam);
    }
  }, [tokenParam]);

  const handleRegeneratePassphrase = () => {
    setInputPassphrase(generateEncryptionPassphrase());
    setRevealingPassphrase(true);
  };

  const handleGenerateToken = async () => {
    setSubmitting(true);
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
        setInputPassphrase("");
        setRevealingPassphrase(false);
        setSubmitting(false);
        return;
      }
    } catch {
      // Fall through to error message below
    }

    setErrorMessage(t("generateFailed"));
    setSubmitting(false);
  };

  const handleStartUsingGenerated = async () => {
    saveEncryptionPassphrase(generatedToken, inputPassphrase);
    await login(generatedToken);
    router.push(`/`);
  };

  const handleVerifyToken = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage("");

    if (!isValidTokenFormat(inputToken)) {
      setErrorMessage(t("invalidToken"));
      setSubmitting(false);
      return;
    }

    try {
      const response = await fetch("/api/v1/user/token/verify", {
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        method: "POST",
        body: JSON.stringify({ token: inputToken }),
      });

      if (response.status == 200) {
        saveEncryptionPassphrase(inputToken, inputPassphrase);
        await login(inputToken);
        router.push(`/`);
        return;
      }

      try {
        const data = await response.json();
        setErrorMessage(data.message || t("verifyFailed"));
      } catch {
        setErrorMessage(t("verifyFailed"));
      }
    } catch {
      setErrorMessage(t("verifyFailed"));
    }
    setSubmitting(false);
  };

  const handleBack = () => {
    if (tokenParam) {
      router.push(`/`);
      return;
    }
    if (showVerifyForm) {
      setShowVerifyForm(false);
      setInputPassphrase("");
      setRevealingPassphrase(false);
      setErrorMessage("");
    } else if (generatedToken) {
      setGeneratedToken("");
      setInputPassphrase("");
      setRevealingPassphrase(false);
      setCopied(false);
    } else {
      router.push(`/`);
    }
  };

  return (
    <div className="card w-full md:w-[32rem] bg-base-100 shadow-xl border border-base-300">
      <div className="card-body gap-4">
        <Logo />
        <button
          type="button"
          className="btn btn-ghost btn-sm gap-1.5 px-2 -ml-2 self-start"
          onClick={handleBack}
        >
          <ArrowLeftIcon className="h-4 w-4" />
          <span>{t("back")}</span>
        </button>

        <div className="flex flex-col gap-0">
          <h2 className="card-title">{t("title")}</h2>
        </div>

        {/* Verify / configure token form */}
        {showVerifyForm ? (
          <form onSubmit={handleVerifyToken} className="flex flex-col gap-4">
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
                autoFocus={!tokenParam}
              />
              <p className="text-xs opacity-60">{t("caseSensitive")}</p>
            </div>

            <PassphraseField
              value={inputPassphrase}
              revealing={revealingPassphrase}
              onChange={setInputPassphrase}
              onToggleReveal={() => setRevealingPassphrase((prev) => !prev)}
              onRegenerate={handleRegeneratePassphrase}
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
        ) : (
          /* Generate token view */
          <div className="flex flex-col gap-4">
            {!generatedToken ? (
              <>
                <p className="text-sm opacity-70">{t("generateSubTitle")}</p>

                <div className="flex gap-3">
                  <button
                    type="button"
                    className="btn btn-primary btn-lg flex-1"
                    disabled={submitting}
                    onClick={handleGenerateToken}
                  >
                    {t("generateButton")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-primary btn-lg flex-1"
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
              </>
            ) : (
              /* Show generated token + optional passphrase */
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
                  value={inputPassphrase}
                  revealing={revealingPassphrase}
                  onChange={setInputPassphrase}
                  onToggleReveal={() => setRevealingPassphrase((prev) => !prev)}
                  onRegenerate={handleRegeneratePassphrase}
                />

                <div className="card-actions justify-end">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleStartUsingGenerated}
                  >
                    {t("startUsing")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function TokenLogin() {
  return (
    <Suspense>
      <TokenLoginForm />
    </Suspense>
  );
}
