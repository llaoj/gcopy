"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import AuthCard from "@/components/auth-card";
import QrScanner from "@/components/qr-scanner";
import { parseLoginPayload } from "@/lib/login-payload";

export default function ScanLogin() {
  const t = useTranslations("TokenLogin");
  const [scanKey, setScanKey] = useState(0);

  return (
    <AuthCard title={t("scanQrButton")}>
      {({ submitting, errorMessage, setErrorMessage, submitLogin }) => (
        <div className="flex flex-col gap-4">
          {errorMessage ? (
            <div className="flex flex-col items-center gap-4 py-6">
              <p className="text-sm text-error text-center">{errorMessage}</p>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setErrorMessage("");
                  setScanKey((prev) => prev + 1);
                }}
              >
                {t("scanQrRetry")}
              </button>
            </div>
          ) : (
            <QrScanner
              key={scanKey}
              onDetect={(rawValue) => {
                const payload = parseLoginPayload(rawValue);
                if (!payload) {
                  setErrorMessage(t("invalidQrCode"));
                  return;
                }
                void submitLogin(payload.token, payload.passphrase);
              }}
              onError={(reason) =>
                setErrorMessage(
                  reason === "denied"
                    ? t("cameraDenied")
                    : t("cameraUnavailable"),
                )
              }
              hintText={t("scanQrHint")}
              loading={submitting}
            />
          )}
        </div>
      )}
    </AuthCard>
  );
}
