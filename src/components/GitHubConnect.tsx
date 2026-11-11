import { t } from "../lib/i18n";
import { useGitHub } from "../lib/github";
import { currentUserId } from "../lib/supabase";

export function GitHubMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * The GitHub row in the account panel: connect, show who, disconnect, and a
 * clear way back when GitHub stops accepting the token. The token itself is
 * never shown.
 */
export function GitHubConnect() {
  const gh = useGitHub(currentUserId());
  return (
    <div className="field gh-connect">
      <label>GitHub</label>
      {gh.status === "none" ? (
        <div className="gh-row">
          <span className="hint">{t("gh.notConnected")}</span>
          <button className="btn ghost gh-btn" onClick={() => void gh.connect()} disabled={gh.busy}>
            <GitHubMark size={14} />
            {gh.busy ? t("gh.connecting") : t("gh.connect")}
          </button>
        </div>
      ) : gh.status === "expired" ? (
        <>
          <p className="gh-error" role="alert">
            {t("gh.errExpired")}
          </p>
          <div className="gh-row">
            <button className="btn ghost gh-btn" onClick={() => void gh.connect()} disabled={gh.busy}>
              <GitHubMark size={14} />
              {gh.busy ? t("gh.connecting") : t("gh.reconnect")}
            </button>
            <button className="btn ghost" onClick={gh.disconnect}>
              {t("gh.disconnect")}
            </button>
          </div>
        </>
      ) : (
        <div className="gh-row">
          <span className="gh-user">
            <GitHubMark size={14} />
            {gh.status === "checking" && !gh.login ? t("gh.checking") : `@${gh.login ?? "…"}`}
          </span>
          <button className="btn ghost" onClick={gh.disconnect} style={{ marginLeft: "auto" }}>
            {t("gh.disconnect")}
          </button>
        </div>
      )}
      {gh.error && gh.status !== "expired" && (
        <p className="gh-error" role="alert">
          {gh.error}
          {gh.status === "none" && (
            <>
              {" "}
              <button className="gh-link" onClick={() => void gh.connect()}>
                {t("gh.reconnect")}
              </button>
            </>
          )}
        </p>
      )}
      <div className="hint">{t("gh.hint")}</div>
    </div>
  );
}
