"use client";

import { Suspense, FormEvent, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useSWRConfig } from "swr";
import Logo from "@/components/logo";
import { userApiRoute } from "@/lib/auth";
import { isValidTokenFormat, saveAuthToken } from "@/lib/auth-token";

function TokenLoginForm() {
  const searchParams = useSearchParams();
  const tokenParam = searchParams.get("token");
  const [showVerifyForm, setShowVerifyForm] = useState<boolean>(!!tokenParam);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [generatedToken, setGeneratedToken] = useState<string>("");
  const [inputToken, setInputToken] = useState<string>(tokenParam || "");
  const [copied, setCopied] = useState<boolean>(false);
  const t = useTranslations("TokenLogin");
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();
  const { mutate } = useSWRConfig();

  useEffect(() => {
    if (tokenParam) {
      setShowVerifyForm(true);
      setInputToken(tokenParam);
    }
  }, [tokenParam]);

  const generateToken = async () => {
    setSubmitting(true);
    setErrorMessage("");

    const response = await fetch("/api/v1/user/token/generate", {
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      method: "POST",
    });

    if (response.status == 200) {
      const data = await response.json();
      saveAuthToken(data.userId);
      await mutate(
        userApiRoute,
        { userId: data.userId, loggedIn: true },
        { revalidate: false },
      );
      setGeneratedToken(data.userId);
      setSubmitting(false);
      return;
    }

    setErrorMessage(t("generateFailed"));
    setSubmitting(false);
  };

  const verifyToken = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage("");

    // 前端校验：8 位字母数字（A-Z, a-z, 0-9）
    if (!isValidTokenFormat(inputToken)) {
      setErrorMessage(t("invalidToken"));
      setSubmitting(false);
      return;
    }

    const response = await fetch("/api/v1/user/token/verify", {
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      method: "POST",
      body: JSON.stringify({ token: inputToken }),
    });

    if (response.status == 200) {
      saveAuthToken(inputToken);
      await mutate(
        userApiRoute,
        { userId: inputToken, loggedIn: true },
        { revalidate: false },
      );
      router.push(`/`);
      return;
    }

    // 处理后端返回的错误
    try {
      const data = await response.json();
      setErrorMessage(data.message || t("verifyFailed"));
    } catch {
      setErrorMessage(t("verifyFailed"));
    }
    setSubmitting(false);
  };

  return (
    <div className="card w-full md:w-[32rem] bg-base-100 shadow-xl">
      <div className="card-body gap-4">
        <Logo />
        <div className="flex items-center">
          <button
            className="btn btn-ghost btn-circle btn-xs"
            onClick={() => {
              if (showVerifyForm) {
                // 如果在填写令牌页面，返回到生成令牌页面
                setShowVerifyForm(false);
                setErrorMessage("");
              } else if (generatedToken) {
                // 如果已生成令牌，返回到生成页面
                setGeneratedToken("");
                setCopied(false);
              } else {
                // 否则返回首页
                router.push(`/`);
              }
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.5}
              stroke="currentColor"
              className="w-4 h-4"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"
              />
            </svg>
          </button>
          <span className="ml-1">{t("back")}</span>
        </div>

        <div className="flex flex-col gap-0">
          <h2 className="card-title">{t("title")}</h2>
        </div>

        {/* Verify token form */}
        {showVerifyForm ? (
          <form onSubmit={verifyToken} className="flex flex-col gap-4">
            <p>{t("verifySubTitle")}</p>

            <div>
              <input
                name="token"
                type="text"
                placeholder={t("placeholder")}
                className="input input-bordered w-full text-center text-xl font-mono"
                maxLength={8}
                value={inputToken}
                onChange={(e) => setInputToken(e.target.value)}
                autoFocus
              />
            </div>

            <p className="text-sm">{t("caseSensitive")}</p>

            {errorMessage && <p className="text-error">{errorMessage}</p>}

            <div className="card-actions justify-end">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
              >
                {t("verifyButton")}
              </button>
            </div>
          </form>
        ) : (
          /* Generate token view */
          <div className="flex flex-col gap-4">
            {!generatedToken ? (
              <>
                <p>{t("generateSubTitle")}</p>

                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-lg flex-1"
                    disabled={submitting}
                    onClick={generateToken}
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

                {errorMessage && <p className="text-error">{errorMessage}</p>}
              </>
            ) : (
              /* Show generated token */
              <>
                <div className="flex flex-col gap-2">
                  <p>{t("yourToken")}</p>
                  <div className="join w-full">
                    <input
                      type="text"
                      readOnly
                      value={generatedToken}
                      className="input input-bordered input-lg join-item flex-1 text-center text-2xl font-mono font-bold focus:outline-none"
                    />
                    <button
                      className="btn btn-outline btn-lg join-item border-base-content/20"
                      onClick={() => {
                        navigator.clipboard.writeText(generatedToken);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                    >
                      {copied ? (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          className="h-6 w-6"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                      ) : (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          className="h-6 w-6"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                          />
                        </svg>
                      )}
                    </button>
                  </div>
                  <p className="text-sm">{t("caseSensitive")}</p>
                </div>

                <div className="card-actions justify-end">
                  <button
                    className="btn btn-primary"
                    onClick={() => router.push(`/`)}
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
