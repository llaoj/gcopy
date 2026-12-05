"use client";

import {
  ArrowPathIcon,
  EyeIcon,
  EyeSlashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";

export default function PassphraseField({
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
