import { useRef, useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { resizeImage, saveAvatar, useAvatar } from "../lib/avatar";
import { Avatar, LogoMark } from "./Shell";
import {
  IconCamera,
  IconChart,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconGear,
  IconPencil,
  IconPin,
  IconShare,
  IconSlash,
  IconSpark,
  IconUser,
} from "./Icons";

export interface ChatActions {
  title: string;
  hasMessages: boolean;
  hasSystemPrompt: boolean;
  onCopy: () => void;
  onSystemPrompt: () => void;
  onExport: () => void;
  onShare: () => void;
}

interface Props {
  userId: string | null;
  email: string | null;
  planLabel: string;
  syncLabel: string;
  savedCount: number;
  chat: ChatActions | null;
  onAccount: () => void;
  onPreferences: () => void;
  onLibrary: () => void;
  onUsage: () => void;
  onSaved: () => void;
  onAbout: () => void;
  onSignOut: () => void;
  onToast: (text: string) => void;
}

function Row({ icon, label, hint, onClick, className = "" }: { icon: ReactNode; label: string; hint?: string; onClick: () => void; className?: string }) {
  return (
    <button className={`set-row ${className}`} onClick={onClick}>
      <span className="set-row-icon">{icon}</span>
      <span className="set-row-label">{label}</span>
      {hint && <span className="set-row-hint">{hint}</span>}
      <IconChevronRight size={16} className="set-row-chev" />
    </button>
  );
}

/** The settings tab: the profile at the top, then everything that lived in the sidebar and the ⋯ menu. */
export function SettingsScreen(p: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const photo = useAvatar(p.userId);
  const [busy, setBusy] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file || !p.userId) return;
    setBusy(true);
    try {
      saveAvatar(p.userId, await resizeImage(file));
    } catch {
      p.onToast(t("set2.photoFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-screen screen" aria-label={t("tab.settings")}>
      <header className="screen-head">
        <LogoMark size={22} className="screen-logo" />
        <h1>{t("tab.settings")}</h1>
      </header>

      <div className="profile-card">
        <button
          className="profile-photo"
          onClick={() => fileRef.current?.click()}
          aria-label={t("set2.changePhoto")}
          disabled={busy}
        >
          <Avatar userId={p.userId} email={p.email} size={72} />
          <span className="profile-photo-badge" aria-hidden="true">
            <IconCamera size={14} />
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="profile-meta">
          <div className="profile-email">{p.email ?? "—"}</div>
          <div className="profile-sub">
            {p.planLabel} · {p.syncLabel}
          </div>
          {photo && p.userId && (
            <button className="profile-remove" onClick={() => saveAvatar(p.userId!, null)}>
              {t("set2.removePhoto")}
            </button>
          )}
        </div>
      </div>

      <div className="set-group">
        <div className="set-group-label">{t("set2.account")}</div>
        <Row icon={<IconUser size={18} />} label={t("app.account")} hint={t("set2.accountHint")} onClick={p.onAccount} className="account-btn" />
        <Row icon={<IconGear size={18} />} label={t("set2.preferences")} hint={t("set2.preferencesHint")} onClick={p.onPreferences} className="prefs-btn" />
      </div>

      <div className="set-group">
        <div className="set-group-label">{t("set2.tools")}</div>
        <Row icon={<IconSlash size={18} />} label={t("home.library")} onClick={p.onLibrary} />
        <Row icon={<IconChart size={18} />} label={t("app.usage")} onClick={p.onUsage} />
        {p.savedCount > 0 && (
          <Row icon={<IconPin size={18} />} label={t("saved.title")} hint={String(p.savedCount)} onClick={p.onSaved} />
        )}
      </div>

      {p.chat && (
        <div className="set-group">
          <div className="set-group-label">{t("set2.thisChat", { title: p.chat.title })}</div>
          {p.chat.hasMessages && <Row icon={<IconCopy size={18} />} label={t("reply.copyAll")} onClick={p.chat.onCopy} />}
          <Row
            icon={<IconPencil size={18} />}
            label={p.chat.hasSystemPrompt ? t("app.editSystemPrompt") : t("app.addSystemPrompt")}
            onClick={p.chat.onSystemPrompt}
          />
          {p.chat.hasMessages && <Row icon={<IconDownload size={18} />} label={t("app.exportChat")} onClick={p.chat.onExport} />}
          {p.chat.hasMessages && <Row icon={<IconShare size={18} />} label={t("share.title")} onClick={p.chat.onShare} />}
        </div>
      )}

      <div className="set-group">
        <Row icon={<IconSpark size={18} />} label={t("set2.about")} onClick={p.onAbout} />
        <button className="set-signout" onClick={p.onSignOut}>
          {t("acct.signOut")}
        </button>
      </div>
    </section>
  );
}
