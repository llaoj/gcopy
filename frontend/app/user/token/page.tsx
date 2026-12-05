"use client";

import {
  ClipboardEvent,
  FormEvent,
  Suspense,
  useEffect,
  useState,
} from "react";
import { CheckIcon, DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import AuthCard from "@/components/auth-card";
import PassphraseField from "@/components/passphrase-field";
import { useTransientValue } from "@/hooks/useTransientValue";
import {
  generateEncryptionPassphrase,
  loadEncryptionPassphrase,
  parseKeyFromUrlHash,
} from "@/lib/encryption-passphrase";
import { parseLoginPayload } from "@/lib/login-payload";
import { getScanLoginPath } from "@/lib/navigation";
import { generateAuthToken } from "@/lib/token-api";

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
  const [copiedTarget, showCopied] = useTransientValue<"token">(2000);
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

  const resetPassphraseState = () => {
    setEncryptionEnabled(false);
    setInputPassphrase("");
    setRevealingPassphrase(false);
  };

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
      router.push("/");
      return;
    }
    if (showVerifyForm) {
      setShowVerifyForm(false);
      resetPassphraseState();
    } else if (generatedToken) {
      setGeneratedToken("");
      resetPassphraseState();
    } else {
      router.push("/");
    }
  };

  return (
    <AuthCard title={t("title")} onBack={handleBack}>
      {({ submitting, errorMessage, setErrorMessage, submitLogin }) => {
        const handleGenerateToken = async () => {
          setGenerating(true);
          setErrorMessage("");

          const token = await generateAuthToken();
          setGenerating(false);
          if (!token) {
            setErrorMessage(t("generateFailed"));
            return;
          }

          setGeneratedToken(token);
          resetPassphraseState();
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

        const passphraseField = (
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
        );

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

              {passphraseField}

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
                        void navigator.clipboard.writeText(generatedToken);
                        showCopied("token");
                      }}
                    >
                      {copiedTarget === "token" ? (
                        <CheckIcon className="h-6 w-6 text-success" />
                      ) : (
                        <DocumentDuplicateIcon className="h-6 w-6" />
                      )}
                    </button>
                  </div>
                  <p className="text-xs opacity-60">{t("caseSensitive")}</p>
                </div>

                {passphraseField}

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
