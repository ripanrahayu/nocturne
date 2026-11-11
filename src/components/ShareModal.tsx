import { useEffect, useState } from "react";
import { createShare, deleteShare, fetchShared, listShares, type ShareLink } from "../lib/features";
import type { Conversation } from "../lib/types";
import type { Session } from "../lib/supabase";
import { copyText } from "../lib/utils";
import { IconCheck, IconCopy, IconTrash, IconX } from "./Icons";
import { Markdown } from "../lib/markdown";
import { t } from "../lib/i18n";

interface Props {
  session: Session;
  conversation: Conversation;
  /** the visible thread, so the share holds what the user is looking at */
  messages: { role: string; content: string }[];
  onClose: () => void;
}

/**
 * Sharing one chat by link.
 *
 * What is uploaded is a snapshot of the visible thread, not the conversation id.
 * A pointer would let anyone holding the link watch later replies arrive, and
 * would break the moment the user branched or edited.
 *
 * The owner keeps a list here so a link shared by mistake can be revoked. That is
 * the only reason the list exists: a share the user cannot see is a share they
 * cannot take back.
 */
export function ShareModal({ session, conversation, messages, onClose }: Props) {
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const urlFor = (token: string) => `${origin}/#/s/${token}`;

  const reload = () => {
    listShares(session)
      .then(setLinks)
      .catch(() => setLinks([]));
  };

  useEffect(reload, [session.access_token]);

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      const row = await createShare(session, conversation.id, conversation.title, {
        title: conversation.title,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        sharedAt: new Date().toISOString(),
      });
      if (!row) throw new Error(t("share.noLink"));
      setLinks((prev) => [row, ...prev]);
      await copyText(urlFor(row.token));
      setCopied(row.token);
      setTimeout(() => setCopied(null), 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("share.createFail"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <div className="modal-title">{t("share.title")}</div>
          <button className="icon-btn" onClick={onClose} aria-label={t("app.close")}>
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p className="hint">
            {t("share.explain")}
          </p>

          <button className="btn primary" disabled={busy || messages.length === 0} onClick={share}>
            {busy ? "…" : t("share.create")}
          </button>

          {messages.length === 0 && <p className="hint">{t("share.empty")}</p>}

          {error && <p className="projects-error">{error}</p>}

          {links.length > 0 && (
            <>
              <div className="field" style={{ marginTop: 16 }}>
                <label>{t("share.links")}</label>
              </div>
              <ul className="memory-list">
                {links.map((l) => (
                  <li key={l.token}>
                    <span>
                      {l.title}
                      <br />
                      <span style={{ fontSize: 11.5, color: "var(--ink-500)" }}>
                        {new Date(l.created_at).toLocaleString()}
                      </span>
                    </span>
                    <button
                      className="icon-btn"
                      title={t("share.copyLink")}
                      onClick={async () => {
                        await copyText(urlFor(l.token));
                        setCopied(l.token);
                        setTimeout(() => setCopied(null), 1600);
                      }}
                    >
                      {copied === l.token ? <IconCheck size={13} /> : <IconCopy size={13} />}
                    </button>
                    <button
                      className="icon-btn"
                      title={t("share.revoke")}
                      onClick={async () => {
                        setLinks((prev) => prev.filter((x) => x.token !== l.token));
                        try {
                          await deleteShare(session, l.token);
                        } catch {
                          setError(t("share.revokeFail"));
                          reload();
                        }
                      }}
                    >
                      <IconTrash size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The read-only page a recipient sees.
 *
 * No app chrome, no composer, no settings: this route exists to be read, and
 * showing a chat input that cannot work would be a lie.
 */
export function SharedView({ token }: { token: string }) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "missing" }
    | { kind: "ready"; title: string; messages: { role: string; content: string }[]; at: string }
  >({ kind: "loading" });

  useEffect(() => {
    let alive = true;
    fetchShared(token)
      .then((row) => {
        if (!alive) return;
        if (!row) {
          setState({ kind: "missing" });
          return;
        }
        setState({
          kind: "ready",
          title: row.title,
          messages: Array.isArray(row.payload?.messages) ? row.payload.messages : [],
          at: row.created_at,
        });
      })
      .catch(() => alive && setState({ kind: "missing" }));
    return () => {
      alive = false;
    };
  }, [token]);

  if (state.kind === "loading") {
    return <div className="shared-view shared-note">{t("share.loading")}</div>;
  }

  if (state.kind === "missing") {
    return (
      <div className="shared-view shared-note">
        <h1>{t("share.notFound")}</h1>
        <p>{t("share.revoked")}</p>
        <a className="btn primary" href="/">
          {t("share.open")}
        </a>
      </div>
    );
  }

  return (
    <div className="shared-view">
      <header className="shared-head">
        <h1>{state.title}</h1>
        <p>
          {t("share.sharedFrom")} · {new Date(state.at).toLocaleDateString()}
        </p>
      </header>

      <div className="shared-thread">
        {state.messages.map((m, i) => (
          <article key={i} className={`shared-msg ${m.role}`}>
            <div className="shared-who">{m.role === "user" ? t("app.you") : t("share.assistant")}</div>
            {/*
             * The same renderer the chat view uses.
             *
             * A shared page used to print the raw string, so a reply that was
             * all headings and fenced code arrived as a wall of backticks and
             * hashes. Sharing is the one moment the content is shown to someone
             * who cannot ask for it again, which made it the worst place to
             * lose the formatting.
             *
             * Markdown builds React elements rather than HTML, so this stays
             * escaped: `<b>x</b>` in a shared reply is still text.
             */}
            <div className="shared-body">
              <Markdown source={m.content} />
            </div>
          </article>
        ))}
      </div>

      <footer className="shared-foot">
        <a className="btn" href="/">
          {t("share.open")}
        </a>
      </footer>
    </div>
  );
}
