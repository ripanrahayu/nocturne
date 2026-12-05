import { useEffect, useState } from "react";
import { safeTemperature } from "../lib/providers";
import { saveTheme, storedTheme, THEME_LABEL, type Theme } from "../lib/theme";
import { useInstall } from "../lib/install";
import { getLang, setLang, LANG_LABEL, t, type Lang } from "../lib/i18n";
import { getFontSize, saveFontSize, type FontSize } from "../lib/fontsize";
import {
  RATE_VALUE,
  getSpeechRate,
  getVoiceURI,
  setSpeechRate,
  setVoiceURI,
  voicesFor,
  type SpeechRate,
} from "../lib/voice";
import type { CustomEndpoint, ProviderId, Settings } from "../lib/types";
import { activeCustomEndpoint, PROVIDERS, resolveProvider } from "../lib/providers";
import { uid } from "../lib/store";
import { probeRiverAccess } from "../lib/riverAccess";
import {
  TRANSCRIPTION_PROVIDERS,
  recordingSupported,
  transcriptionSettings,
  type TranscriptionProviderId,
} from "../lib/transcribe";
import { resetBrowserDead } from "../lib/dictation";
import { listOllamaModels, listOpenAiModels } from "../lib/api";
import { IconTrash, IconX } from "./Icons";
import { SecretInput } from "./SecretInput";
import type { Memory } from "../lib/features";

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
  onWipe: () => void;
  /** The model the open conversation uses, for model-specific warnings. */
  activeModel?: string;
  /** Which section to show first — the Settings tab's rows deep-link here. */
  initialTab?: Tab;
  /** Null when signed out: memory needs an account to sync across devices. */
  memories: Memory[];
  onAddMemory: (text: string) => void;
  onDeleteMemory: (id: string) => void;
  signedIn: boolean;
}

export type SettingsTab = "provider" | "generation" | "appearance" | "memory" | "data";
type Tab = SettingsTab;

export function SettingsModal({
  settings,
  onChange,
  onClose,
  onExport,
  onImport,
  onWipe,
  activeModel,
  memories,
  onAddMemory,
  onDeleteMemory,
  signedIn,
  initialTab,
}: Props) {
  const [memoryDraft, setMemoryDraft] = useState("");
  /*
   * Read once per render rather than stored in state: the settings prop is the
   * single source of truth, and a copy in state is how a checkbox ends up
   * disagreeing with what is saved.
   */
  const tr = transcriptionSettings(settings);
  const tp = TRANSCRIPTION_PROVIDERS[tr.provider];
  /*
   * Asked once here so the hint can explain a missing feature rather than
   * offering a switch that silently does nothing on this browser.
   */
  const recorderOk = recordingSupported();
  /* Only drives the confirmation label on the reset button. */
  const [engineReset, setEngineReset] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab ?? "provider");
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [fontSize, setFontSize] = useState<FontSize>(getFontSize());
  const [rate, setRate] = useState<SpeechRate>(getSpeechRate());
  const [voiceURI, setVoice] = useState<string | null>(getVoiceURI());
  const [theme, setTheme] = useState<Theme>(() => storedTheme());
  const install = useInstall();
  /*
   * Declared before the voice list: a state initialiser runs during render, so
   * reading `lang` above its own declaration is a temporal-dead-zone crash, not
   * a stale value. It took the whole settings screen down.
   */
  const [lang, setLangState] = useState<Lang>(() => getLang());
  const [voiceList, setVoiceList] = useState<SpeechSynthesisVoice[]>(() => voicesFor(lang));
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const provider = resolveProvider(settings);
  /* The saved custom endpoint currently active, if any (else the legacy slot). */
  const activeEndpoint = activeCustomEndpoint(settings);
  const savedEndpoints = settings.customEndpoints ?? [];
  /* The picker value: a saved endpoint reads "custom:<id>", built-ins read their id. */
  const providerSelectValue =
    settings.providerId === "custom" && settings.activeCustomEndpointId
      ? `custom:${settings.activeCustomEndpointId}`
      : settings.providerId;
  /* Draft for the "add endpoint" form, kept local until Save. */
  const [epName, setEpName] = useState("");
  const [epBaseUrl, setEpBaseUrl] = useState("");
  const [epKey, setEpKey] = useState("");
  const [epModel, setEpModel] = useState("");
  /** Patch a field of the active saved endpoint, keeping the list in sync. */
  const updateActiveEndpoint = (patch: Partial<CustomEndpoint>) => {
    if (!activeEndpoint) return;
    onChange({
      customEndpoints: savedEndpoints.map((e) =>
        e.id === activeEndpoint.id ? { ...e, ...patch } : e,
      ),
    });
  };
  /** Save the draft as a new endpoint and select it. */
  const addEndpoint = () => {
    const name = epName.trim() || epBaseUrl.trim() || "Endpoint";
    const id = uid();
    onChange({
      customEndpoints: [
        ...savedEndpoints,
        { id, name, baseUrl: epBaseUrl.trim(), apiKey: epKey.trim(), model: epModel.trim() },
      ],
      providerId: "custom",
      activeCustomEndpointId: id,
      providerChosen: true,
    });
    setEpName("");
    setEpBaseUrl("");
    setEpKey("");
    setEpModel("");
  };
  /** Delete a saved endpoint; if it was active, fall back to the legacy slot. */
  const deleteEndpoint = (id: string) => {
    onChange({
      customEndpoints: savedEndpoints.filter((e) => e.id !== id),
      ...(settings.activeCustomEndpointId === id ? { activeCustomEndpointId: undefined } : {}),
    });
  };
  /*
   * River is owner-only: the server refuses anyone off the allowlist, so the
   * picker asks first and disables the option instead of letting someone
   * select a provider that can only fail. Locked until the probe says yes.
   */
  const [riverAllowed, setRiverAllowed] = useState(false);
  useEffect(() => {
    let alive = true;
    void probeRiverAccess().then((r) => {
      if (alive) setRiverAllowed(r === "allowed");
    });
    return () => {
      alive = false;
    };
  }, []);

  const probeModels = async () => {
    setProbeMsg(t("model.refreshing"));
    setOllamaModels([]);
    try {
      const models =
        provider.id === "custom"
          ? await listOpenAiModels(
              provider.baseUrl,
              activeEndpoint?.apiKey ?? settings.keys.custom ?? "",
            )
          : await listOllamaModels(settings.customBaseUrl || PROVIDERS.ollama.baseUrl);
      setOllamaModels(models);
      setProbeMsg(
        models.length ? t("set.foundModels", { n: models.length }) : t("set.noModels"),
      );
    } catch (err) {
      setProbeMsg(t("set.failed", { msg: (err as Error).message }));
    }
  };

  /*
   * getVoices() is empty until the engine has loaded, so this fills in a moment
   * later. Without the listener the picker stays blank for the whole session on
   * Android, which looks like the app has no voices at all.
   */
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const load = () => setVoiceList(voicesFor(lang));
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, [lang]);

  /* Speaking a sample is the only way to know what a voice sounds like. */
  const previewVoice = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(
      lang === "id"
        ? "Halo, begini suara jawaban dibacakan."
        : "Hello, this is how replies will sound.",
    );
    const picked = voiceList.find((v) => v.voiceURI === voiceURI) ?? voiceList[0];
    if (picked) {
      u.voice = picked;
      u.lang = picked.lang;
    } else {
      u.lang = lang;
    }
    u.rate = RATE_VALUE[rate];
    window.speechSynthesis.speak(u);
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head">
          <div className="modal-title">{t("app.settings")}</div>
          <button className="icon-btn" onClick={onClose} aria-label={t("app.close")}>
            <IconX size={17} />
          </button>
        </div>

        <div style={{ padding: "14px 18px 0" }}>
          <div className="tabs">
            <button className={`tab${tab === "provider" ? " active" : ""}`} onClick={() => setTab("provider")}>
              {t("tab.provider")}
            </button>
            <button className={`tab${tab === "generation" ? " active" : ""}`} onClick={() => setTab("generation")}>
              {t("tab.generation")}
            </button>
            <button className={`tab${tab === "appearance" ? " active" : ""}`} onClick={() => setTab("appearance")}>
              {t("tab.appearance")}
            </button>
            <button className={`tab${tab === "memory" ? " active" : ""}`} onClick={() => setTab("memory")}>
              {t("tab.memory")}
            </button>
            <button className={`tab${tab === "data" ? " active" : ""}`} onClick={() => setTab("data")}>
              {t("tab.data")}
            </button>
          </div>
        </div>

        <div className="modal-body">
          {tab === "provider" && (
            <>
              <div className="field">
                <label>{t("settings.provider")}</label>
                <select
                  className="select"
                  value={providerSelectValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v.startsWith("custom:")) {
                      onChange({
                        providerId: "custom",
                        activeCustomEndpointId: v.slice("custom:".length),
                        providerChosen: true,
                      });
                    } else {
                      onChange({
                        providerId: v as ProviderId,
                        activeCustomEndpointId: undefined,
                        providerChosen: true,
                      });
                    }
                  }}
                >
                  {Object.values(PROVIDERS).map((p) => (
                    <option key={p.id} value={p.id} disabled={p.id === "river" && !riverAllowed}>
                      {p.id === "ollama" || p.id === "custom" ? t(`prov.${p.id}`) : p.label}
                      {p.id === "river" && !riverAllowed ? ` — ${t("set.riverOwnerOnly")}` : ""}
                    </option>
                  ))}
                  {savedEndpoints.map((ep) => (
                    <option key={ep.id} value={`custom:${ep.id}`}>
                      {ep.name}
                    </option>
                  ))}
                </select>
                <div className="hint">
                  {t("set.endpoint")} <code>{provider.baseUrl || t("set.setBelow")}</code> · {t("set.protocol")}{" "}
                  <code>{provider.protocol}</code>
                </div>
                {settings.providerChosen === false && (
                  <div className="hint">{t("set.pickProvider")}</div>
                )}
              </div>

              {(provider.id === "custom" || provider.id === "ollama") && (
                <div className="field">
                  <label>{t("set.baseUrl")}</label>
                  <input
                    className="input mono"
                    placeholder={
                      provider.id === "custom"
                        ? "https://openrouter.ai/api"
                        : "http://localhost:11434"
                    }
                    value={
                      provider.id === "custom"
                        ? activeEndpoint?.baseUrl ?? settings.customBaseUrl
                        : settings.customBaseUrl || PROVIDERS.ollama.baseUrl
                    }
                    onChange={(e) =>
                      provider.id === "custom" && activeEndpoint
                        ? updateActiveEndpoint({ baseUrl: e.target.value })
                        : onChange({ customBaseUrl: e.target.value })
                    }
                  />
                  <div className="hint">
                    {provider.id === "custom" ? (
                      <>
                        {t("set.customHint1")} <code>/v1/chat/completions</code>.
                        <br />
                        {t("set.customHint2")} <code>access-control-allow-origin</code>.{" "}
                        {t("set.customHint3")}
                      </>
                    ) : (
                      <>
                        {t("set.ollamaHint1")} <code>/v1/chat/completions</code> {t("set.ollamaHint2")}{" "}
                        <code>OLLAMA_ORIGINS=*</code> {t("set.ollamaHint3")}
                      </>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <button className="btn ghost" onClick={probeModels}>
                      {provider.id === "custom" ? t("set.testConnection") : t("set.probeModels")}
                    </button>
                    {probeMsg && <span className="hint">{probeMsg}</span>}
                  </div>
                  {ollamaModels.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {ollamaModels.map((m) => (
                        <button
                          key={m}
                          className="chip"
                          onClick={() =>
                            activeEndpoint
                              ? updateActiveEndpoint({ model: m })
                              : onChange({ customModel: m })
                          }
                          title={t("set.useModel")}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {provider.id === "custom" && (
                <div className="field">
                  <label>{t("set.modelId")}</label>
                  <input
                    className="input mono"
                    placeholder={t("set.modelIdPlaceholder")}
                    value={activeEndpoint?.model ?? settings.customModel}
                    onChange={(e) =>
                      activeEndpoint
                        ? updateActiveEndpoint({ model: e.target.value })
                        : onChange({ customModel: e.target.value })
                    }
                  />
                  <div className="hint">
                    {t("set.modelHintA")} <b>{t("set.testConnection")}</b> {t("set.modelHintB")}
                  </div>
                </div>
              )}

              {provider.id === "custom" && (
                <div className="field">
                  <label>Saved endpoints</label>
                  {savedEndpoints.length === 0 ? (
                    <div className="hint">
                      No saved endpoints yet. Add one below so you can switch without
                      re-typing the URL, key and model.
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {savedEndpoints.map((ep) => (
                        <div key={ep.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <button
                            className="btn ghost"
                            style={{
                              flex: 1,
                              justifyContent: "flex-start",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            onClick={() =>
                              onChange({
                                providerId: "custom",
                                activeCustomEndpointId: ep.id,
                                providerChosen: true,
                              })
                            }
                          >
                            {ep.name}
                            {ep.id === settings.activeCustomEndpointId ? " ✓" : ""}
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() => deleteEndpoint(ep.id)}
                            aria-label={`Delete ${ep.name}`}
                          >
                            <IconTrash size={15} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                    <input
                      className="input"
                      placeholder="Name (e.g. Yeta)"
                      value={epName}
                      onChange={(e) => setEpName(e.target.value)}
                    />
                    <input
                      className="input mono"
                      placeholder="Base URL (e.g. https://platform.yeta.ai)"
                      value={epBaseUrl}
                      onChange={(e) => setEpBaseUrl(e.target.value)}
                    />
                    <SecretInput
                      className="input mono"
                      placeholder="API key"
                      value={epKey}
                      onChange={(e) => setEpKey(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <input
                      className="input mono"
                      placeholder="Model ID (e.g. deepseek-v4.1-flash-uncensored)"
                      value={epModel}
                      onChange={(e) => setEpModel(e.target.value)}
                    />
                    <div>
                      <button
                        className="btn ghost"
                        onClick={addEndpoint}
                        disabled={!epBaseUrl.trim()}
                      >
                        Add endpoint
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {provider.needsKey && (
                <div className="field">
                  <label>{provider.label} {t("settings.apiKey")}</label>
                  <SecretInput
                    className="input mono"
                    
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={provider.id === "anthropic" ? "sk-ant-…" : "sk-…"}
                    value={activeEndpoint?.apiKey ?? settings.keys[settings.providerId] ?? ""}
                    onChange={(e) =>
                      activeEndpoint
                        ? updateActiveEndpoint({ apiKey: e.target.value })
                        : onChange({
                            keys: { ...settings.keys, [settings.providerId]: e.target.value },
                          })
                    }
                  />
                  <div className="hint">
                    {t("set.keyHint")}
                    {provider.id === "anthropic" && (
                      <>
                        {" "}
                        {t("set.anthropicHintA")} <code>anthropic-dangerous-direct-browser-access</code>{" "}
                        {t("set.anthropicHintB")}
                      </>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "provider" && (
            <>
              {/*
                Speech to text lives beside the chat keys because that is where
                someone looks for a key field, but it is a separate choice: the
                model that writes a draft and the service that hears it have
                nothing to do with each other. The key never leaves this device.
              */}
              <div className="field">
                <label>{t("set.dictation")}</label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={tr.enabled}
                    onChange={(e) => onChange({ transcription: { ...tr, enabled: e.target.checked } })}
                  />
                  <span>{t("set.dictateByRecording")}</span>
                </label>
                <div className="hint">
                  {recorderOk
                    ? t("set.dictateHintOk")
                    : t("set.dictateHintNo")}
                </div>
                {/*
                  A way back from a remembered decision.

                  The app writes off a recogniser that has failed repeatedly, so
                  the next visit does not waste a press on it. That is right until
                  the browser is updated or the same account is opened elsewhere on
                  the same phone, at which point the write-off would be permanent
                  with no way to undo it — which is worse than the bug it avoids.
                */}
                <button type="button" className="btn ghost btn-sm" onClick={() => {
                  resetBrowserDead();
                  setEngineReset(true);
                }}>
                  {engineReset ? t("set.engineForgotten") : t("set.engineForget")}
                </button>
              </div>

              {tr.enabled && (
                <>
                  <div className="field">
                    <label>{t("set.service")}</label>
                    <select
                      className="input"
                      value={tr.provider}
                      onChange={(e) => {
                        const id = e.target.value as TranscriptionProviderId;
                        /*
                         * The model is reset with the provider: model ids are not
                         * portable between them, and carrying "whisper-1" over to
                         * Groq would produce a 404 that looks like a key problem.
                         */
                        onChange({
                          transcription: {
                            ...tr,
                            provider: id,
                            model: TRANSCRIPTION_PROVIDERS[id].models[0],
                          },
                        });
                      }}
                    >
                      {(Object.keys(TRANSCRIPTION_PROVIDERS) as TranscriptionProviderId[]).map((id) => (
                        <option key={id} value={id}>
                          {TRANSCRIPTION_PROVIDERS[id].label}
                        </option>
                      ))}
                    </select>
                    <div className="hint">{t(`tnote.${tr.provider}`)}</div>
                  </div>

                  <div className="field">
                    <label>{tp.label} {t("settings.apiKey")}</label>
                    <SecretInput
                      className="input mono"
                      
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={tp.keyHint}
                      value={tr.apiKey}
                      onChange={(e) => onChange({ transcription: { ...tr, apiKey: e.target.value } })}
                    />
                    <div className="hint">
                      {t("set.tKeyHint", { label: tp.label })} {t("set.getKeyAt")}{" "}
                      <a href={tp.keyUrl} target="_blank" rel="noreferrer noopener">
                        {tp.keyUrl.replace("https://", "")}
                      </a>
                      .
                    </div>
                  </div>

                  <div className="field">
                    <label>{t("settings.model")}</label>
                    <select
                      className="input"
                      value={tr.model}
                      onChange={(e) => onChange({ transcription: { ...tr, model: e.target.value } })}
                    >
                      {tp.models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label>{t("settings.language")}</label>
                    <select
                      className="input"
                      value={tr.language}
                      onChange={(e) => onChange({ transcription: { ...tr, language: e.target.value } })}
                    >
                      <option value="id">{t("set.langIndonesian")}</option>
                      <option value="en">{t("set.langEnglish")}</option>
                      <option value="">{t("set.langDetect")}</option>
                    </select>
                    <div className="hint">
                      {t("set.langHint")}
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {tab === "appearance" && (
            <>
              <div className="field">
                <label>{t("settings.language")}</label>
                <div className="theme-choices" role="radiogroup" aria-label={t("settings.language")}>
                  {(["en", "id"] as Lang[]).map((l) => (
                    <button
                      key={l}
                      role="radio"
                      aria-checked={lang === l}
                      className={`theme-choice${lang === l ? " active" : ""}`}
                      onClick={() => {
                        setLang(l);
                        setLangState(l);
                      }}
                    >
                      {LANG_LABEL[l]}
                    </button>
                  ))}
                </div>
                <p className="hint">{t("set.hintLang")}</p>
              </div>

              <div className="field">
                <label>{t("settings.theme")}</label>
                <div className="theme-choices" role="radiogroup" aria-label={t("settings.theme")}>
                  {(["dark", "light", "auto"] as Theme[]).map((choice) => (
                    <button
                      key={choice}
                      role="radio"
                      aria-checked={theme === choice}
                      className={`theme-choice${theme === choice ? " active" : ""}`}
                      onClick={() => {
                        setTheme(choice);
                        // Saved immediately: a theme that only applies after
                        // pressing Save is a theme you cannot judge.
                        saveTheme(choice);
                      }}
                    >
                      {t(`theme.${choice}`)}
                    </button>
                  ))}
                </div>
                <p className="hint">{t("set.hintTheme")}</p>
              </div>

              <div className="field">
                <label>{t("set.fontSize")}</label>
                <div className="theme-choices" role="radiogroup" aria-label={t("set.fontSize")}>
                  {(["small", "medium", "large"] as FontSize[]).map((size) => (
                    <button
                      key={size}
                      role="radio"
                      aria-checked={fontSize === size}
                      className={`theme-choice${fontSize === size ? " active" : ""}`}
                      onClick={() => {
                        setFontSize(size);
                        saveFontSize(size);
                      }}
                    >
                      {t(`font.${size}`)}
                    </button>
                  ))}
                </div>
                <p className="hint">{t("set.hintFont")}</p>
              </div>

              {/*
                Reading aloud has its own voice and speed. Both are worth setting
                once: a default voice in the wrong language is unlistenable, and a
                speed that is right for one person is exhausting for another.
              */}
              <div className="field">
                <label>{t("set.speech")}</label>
                <div className="theme-choices" role="radiogroup" aria-label={t("set.speechRate")}>
                  {(["slow", "normal", "fast"] as SpeechRate[]).map((r) => (
                    <button
                      key={r}
                      role="radio"
                      aria-checked={rate === r}
                      className={`theme-choice${rate === r ? " active" : ""}`}
                      onClick={() => {
                        setRate(r);
                        setSpeechRate(r);
                      }}
                    >
                      {t(`rate.${r}`)}
                    </button>
                  ))}
                </div>

                {voiceList.length > 0 && (
                  <select
                    className="text-input voice-select"
                    aria-label={t("set.speechVoice")}
                    value={voiceURI ?? ""}
                    onChange={(e) => {
                      const next = e.target.value || null;
                      setVoice(next);
                      setVoiceURI(next);
                    }}
                  >
                    <option value="">{t("set.speechAuto")}</option>
                    {voiceList.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                )}

                <button className="ghost-btn" onClick={previewVoice}>
                  {t("set.speechTest")}
                </button>
                <p className="hint">{t("set.speechHint")}</p>
              </div>

              {/* Installing is the difference between a tab you lose and an app. */}
              {install.installed ? (
                <div className="field">
                  <label>{t("settings.install")}</label>
                  <p className="hint">{t("set.installed")}</p>
                </div>
              ) : install.available ? (
                <div className="field">
                  <label>{t("settings.install")}</label>
                  <button className="btn primary" onClick={() => void install.install()}>
                    {t("settings.installBtn")}
                  </button>
                  <p className="hint">{t("set.installHint")}</p>
                </div>
              ) : (
                <div className="field">
                  <label>{t("settings.install")}</label>
                  <p className="hint">
                    {t("set.installManual")}
                  </p>
                </div>
              )}
            </>
          )}

          {tab === "generation" && (
            <>
              <div className="field">
                <label>{t("set.systemPrompt")}</label>
                <textarea
                  className="textarea"
                  placeholder={t("set.sysPlaceholder")}
                  value={settings.systemPrompt}
                  onChange={(e) => onChange({ systemPrompt: e.target.value })}
                />
                <div className="hint">{t("set.hintSys")}</div>
              </div>

              <div className="field">
                <label>{t("set.temperature")}</label>
                <div className="range-row">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={settings.temperature}
                    onChange={(e) => onChange({ temperature: Number(e.target.value) })}
                  />
                  <span className="range-val">{settings.temperature.toFixed(2)}</span>
                </div>
                {(() => {
                  /*
                   * A temperature past the model's ceiling is the most common
                   * way to get a reply that repeats itself and drifts between
                   * languages. It looks like a broken model, so say what it is
                   * before the call is spent.
                   */
                  const ceiling = safeTemperature(activeModel || settings.customModel || "");
                  if (ceiling === undefined || settings.temperature <= ceiling) return null;
                  return (
                    <p className="field-warn">
                      {t("set.tempWarn", { n: ceiling })}
                    </p>
                  );
                })()}
              </div>

              <div className="field">
                <label>{t("set.maxTokens")}</label>
                <div className="range-row">
                  <button
                    type="button"
                    className="range-step"
                    aria-label="−"
                    onClick={() => onChange({ maxTokens: Math.max(256, settings.maxTokens - 256) })}
                  >
                    −
                  </button>
                  <input
                    type="range"
                    min={256}
                    max={32000}
                    step={256}
                    value={settings.maxTokens}
                    onChange={(e) => onChange({ maxTokens: Number(e.target.value) })}
                  />
                  <button
                    type="button"
                    className="range-step"
                    aria-label="+"
                    onClick={() => onChange({ maxTokens: Math.min(32000, settings.maxTokens + 256) })}
                  >
                    +
                  </button>
                  <span className="range-val">{settings.maxTokens}</span>
                </div>
              </div>

              <div className="field">
                <label>{t("set.historyWindow")}</label>
                <select
                  className="select"
                  value={settings.historyLimit}
                  onChange={(e) => onChange({ historyLimit: Number(e.target.value) })}
                >
                  <option value={4}>{t("set.lastN", { n: 4 })}</option>
                  <option value={10}>{t("set.lastN", { n: 10 })}</option>
                  <option value={20}>{t("set.lastN", { n: 20 })}</option>
                  <option value={50}>{t("set.lastN", { n: 50 })}</option>
                  <option value={0}>{t("set.entireConversation")}</option>
                </select>
                <div className="hint">{t("set.hintFewer")}</div>
              </div>

              <div className="field">
                <label>{t("set.streaming")}</label>
                <select
                  className="select"
                  value={settings.streaming ? "on" : "off"}
                  onChange={(e) => onChange({ streaming: e.target.value === "on" })}
                >
                  <option value="on">{t("set.streamOn")}</option>
                  <option value="off">{t("set.streamOff")}</option>
                </select>
              </div>
            </>
          )}

          {tab === "memory" && (
            <>
              <div className="field">
                <label>{t("tab.memory")}</label>
                <p className="hint">{t("set.memoryHint")}</p>
              </div>

              {!signedIn ? (
                <p className="hint">{t("set.memorySignIn")}</p>
              ) : (
                <>
                  <div className="memory-add">
                    <input
                      value={memoryDraft}
                      placeholder={t("set.memoryPlaceholder")}
                      maxLength={400}
                      onChange={(e) => setMemoryDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && memoryDraft.trim()) {
                          onAddMemory(memoryDraft);
                          setMemoryDraft("");
                        }
                      }}
                    />
                    <button
                      className="btn primary"
                      disabled={!memoryDraft.trim()}
                      onClick={() => {
                        onAddMemory(memoryDraft);
                        setMemoryDraft("");
                      }}
                    >
                      {t("set.memoryAdd")}
                    </button>
                  </div>

                  {memories.length === 0 ? (
                    <p className="hint">{t("set.memoryEmpty")}</p>
                  ) : (
                    <ul className="memory-list">
                      {memories.map((m) => (
                        <li key={m.id}>
                          <span>{m.content}</span>
                          <button
                            className="icon-btn"
                            title={t("set.memoryForget")}
                            onClick={() => onDeleteMemory(m.id)}
                          >
                            <IconTrash size={13} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          )}

          {tab === "data" && (
            <>
              <div className="field">
                <label>{t("set.exportAll")}</label>
                <div className="hint">{t("set.hintExport")}</div>
                <div>
                  <button className="btn ghost" onClick={onExport}>
                    {t("set.exportJson")}
                  </button>
                </div>
              </div>

              <div className="field">
                <label>{t("set.import")}</label>
                <div className="hint">{t("set.hintImport")}</div>
                <div>
                  <label className="btn ghost" style={{ display: "inline-block", cursor: "pointer" }}>
                    {t("set.chooseFile")}
                    <input
                      type="file"
                      accept="application/json"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onImport(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="field">
                <label>{t("set.erase")}</label>
                <div className="hint">{t("set.hintWipe")}</div>
                <div>
                  <button className="btn danger" onClick={onWipe}>
                    {t("set.eraseAll")}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="modal-foot">
          <button className="btn primary" onClick={onClose}>
            {t("lib.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
