import { useState } from "react";
import { t } from "../lib/i18n";
import { PROVIDERS } from "../lib/providers";
import { useRiverAccess, type RiverAccess } from "../lib/riverAccess";
import type { Session } from "../lib/supabase";
import type { ProviderId, Settings } from "../lib/types";
import { SecretInput } from "./SecretInput";

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  session: Session | null;
  onDone: () => void;
}

/** Whether River may be picked; anything but a confirmed "allowed" is locked. */
export function riverSelectable(access: RiverAccess): boolean {
  return access === "allowed";
}

/**
 * Shown to accounts that have not picked a provider yet. River stays visible
 * but cannot be chosen unless the server confirmed access (fail closed).
 */
export function ProviderSetup({ settings, onChange, session, onDone }: Props) {
  const access = useRiverAccess(session);
  const [picked, setPicked] = useState<ProviderId | null>(
    settings.providerId === "river" && !riverSelectable(access) ? null : (settings as any).providerChosen ? settings.providerId : null,
  );
  const [keys, setKeys] = useState<Record<string, string>>({ ...settings.keys });
  const [baseUrl, setBaseUrl] = useState(settings.customBaseUrl ?? "");
  const [model, setModel] = useState(settings.customModel ?? "");
  const [err, setErr] = useState<string | null>(null);

  const provider = picked ? PROVIDERS[picked] : null;

  const save = () => {
    if (!picked || !provider) return;
    if (picked === "river" && !riverSelectable(access)) return;
    if (provider.needsKey && !(keys[picked] ?? "").trim()) return setErr(t("sec.needKey"));
    if (picked === "custom" && !baseUrl.trim()) return setErr(t("sec.needUrl"));
    const patch: Partial<Settings> = { providerId: picked, keys: { ...settings.keys, ...keys } };
    if (picked === "custom" || picked === "ollama") {
      patch.customBaseUrl = baseUrl.trim();
      if (picked === "custom") patch.customModel = model.trim();
    }
    onChange(patch);
    onDone();
  };

  return (
    <div className="scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="provider-setup-title">
        <div className="modal-head">
          <div className="modal-title" id="provider-setup-title">
            {t("sec.setupTitle")}
          </div>
        </div>
        <div className="modal-body">
          <div className="hint">{t("sec.setupSub")}</div>
          <div role="radiogroup" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {Object.values(PROVIDERS).map((p) => {
              const locked = p.id === "river" && !riverSelectable(access);
              const on = picked === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-disabled={locked}
                  data-provider={p.id}
                  title={locked ? t("sec.riverLocked") : undefined}
                  onClick={() => {
                    if (locked) return;
                    setPicked(p.id);
                    setErr(null);
                  }}
                  style={{
                    textAlign: "left",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: `1px solid ${on ? "var(--accent, #f08a24)" : "var(--ink-700)"}`,
                    background: "transparent",
                    color: "inherit",
                    opacity: locked ? 0.5 : 1,
                    cursor: locked ? "not-allowed" : "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <b>{p.id === "ollama" || p.id === "custom" ? t(`prov.${p.id}`) : p.label}</b>
                    {p.id === "river" && access !== "allowed" && (
                      <span className="hint">{access === "checking" ? t("sec.checking") : t("sec.ownerOnly")}</span>
                    )}
                  </div>
                  <div className="hint">{t(`sec.desc.${p.id}`)}</div>
                </button>
              );
            })}
          </div>

          {provider?.needsKey && picked && (
            <div className="field">
              <label>
                {provider.label} {t("settings.apiKey")}
              </label>
              <SecretInput
                className="input mono"
                autoComplete="off"
                spellCheck={false}
                placeholder={picked === "anthropic" ? "sk-ant-…" : "sk-…"}
                value={keys[picked] ?? ""}
                onChange={(e) => setKeys({ ...keys, [picked]: e.target.value })}
              />
            </div>
          )}
          {(picked === "custom" || picked === "ollama") && (
            <div className="field">
              <label>{t("set.baseUrl")}</label>
              <input
                className="input mono"
                placeholder={picked === "custom" ? "https://openrouter.ai/api" : "http://localhost:11434"}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
          )}
          {picked === "custom" && (
            <div className="field">
              <label>{t("set.modelId")}</label>
              <input
                className="input mono"
                placeholder={t("set.modelIdPlaceholder")}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </div>
          )}
          {err && (
            <div className="hint" role="alert">
              {err}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn primary" onClick={save} disabled={!picked}>
            {t("sec.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
