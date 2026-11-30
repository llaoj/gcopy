"use client";

import { ReactNode, useCallback, useState } from "react";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Logo from "@/components/logo";
import useAuth from "@/lib/auth";
import { isValidTokenFormat } from "@/lib/auth-token";
import { saveEncryptionPassphrase } from "@/lib/encryption-passphrase";

export interface AuthCardHelpers {
  submitting: boolean;
  errorMessage: string;
  setErrorMessage: (message: string) => void;
  submitLogin: (
    token: string,
    passphrase: string,
    options?: { skipVerify?: boolean },
  ) => Promise<void>;
}

export default function AuthCard({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack?: () => void;
  children: (helpers: AuthCardHelpers) => ReactNode;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const t = useTranslations("TokenLogin");
  const router = useRouter();
  const { login } = useAuth();

  const submitLogin = useCallback(
    async (
      token: string,
      passphrase: string,
      options?: { skipVerify?: boolean },
    ) => {
      setSubmitting(true);
      setErrorMessage("");

      if (!isValidTokenFormat(token)) {
        setErrorMessage(t("invalidToken"));
        setSubmitting(false);
        return;
      }

      if (options?.skipVerify) {
        saveEncryptionPassphrase(token, passphrase);
        await login(token);
        router.push(`/`);
        return;
      }

      try {
        const response = await fetch("/api/v1/user/token/verify", {
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          method: "POST",
          body: JSON.stringify({ token }),
        });

        if (response.status == 200) {
          saveEncryptionPassphrase(token, passphrase);
          await login(token);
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
    },
    [login, router, t],
  );

  const handleBack = () => {
    setErrorMessage("");
    if (onBack) {
      onBack();
      return;
    }
    router.push(`/`);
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
          <h2 className="card-title">{title}</h2>
        </div>

        {children({ submitting, errorMessage, setErrorMessage, submitLogin })}
      </div>
    </div>
  );
}
