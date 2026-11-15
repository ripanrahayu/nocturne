import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import {
  GitHubError,
  listBranches,
  listRepos,
  loadChatRepo,
  saveChatRepo,
  useGitHub,
  type GitHubRepo,
} from "../lib/github";
import { currentUserId } from "../lib/supabase";
import { GitHubMark } from "./GitHubConnect";
import { IconX } from "./Icons";

interface Props {
  conversationId: string;
  onClose: () => void;
}

/**
 * Bind one repository to this chat — its project, the way a Hoplite thread
 * belongs to a repo. The binding is per account + conversation, stored on
 * the device next to the GitHub connection itself; pushes from this chat
 * open on it.
 */
export function GitHubProjectDialog({ conversationId, onClose }: Props) {
  const userId = currentUserId();
  const gh = useGitHub(userId);
  const [binding] = useState(() => loadChatRepo(userId, conversationId));
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [chosen, setChosen] = useState("");
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState("");

  useEffect(() => {
    if (!gh.token || repos) return;
    let live = true;
    listRepos(gh.token)
      .then((list) => {
        if (!live) return;
        setRepos(list);
        if (list[0]) {
          setChosen((c) =>
            c || (binding && list.some((r) => r.full_name === binding.fullName)
              ? binding.fullName
              : list[0].full_name),
          );
        }
      })
      .catch((err) => {
        if (!live) return;
        if (err instanceof GitHubError && err.needsReconnect) gh.markExpired();
        setRepoError((err as Error).message);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gh.token, repos]);

  /* Branches of the chosen repository; a failed listing falls back to the
   * default branch alone, so binding a project is never blocked. */
  useEffect(() => {
    if (!gh.token || !chosen) return;
    const repo = repos?.find((r) => r.full_name === chosen);
    if (!repo) return;
    let live = true;
    setBranches(null);
    setBranch("");
    listBranches(gh.token, chosen)
      .then((list) => {
        if (!live) return;
        setBranches(list);
        const preferred = binding && chosen === binding.fullName ? binding.branch : null;
        setBranch(
          preferred && list.includes(preferred)
            ? preferred
            : list.includes(repo.default_branch)
              ? repo.default_branch
              : (list[0] ?? ""),
        );
      })
      .catch(() => {
        if (!live) return;
        setBranches([repo.default_branch]);
        setBranch(repo.default_branch);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, gh.token, repos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const notConnected = gh.status === "none" || gh.status === "expired";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal gh-push"
        role="dialog"
        aria-modal="true"
        aria-label={t("gh.projectTitle")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>
            <GitHubMark size={16} /> {t("gh.projectTitle")}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label={t("art.close")}>
            <IconX size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p className="hint">{t("gh.projectHint")}</p>
          {!userId ? (
            <p className="gh-error" role="alert">
              {t("gh.errSignedOut")}
            </p>
          ) : notConnected ? (
            <>
              <p className={gh.status === "expired" ? "gh-error" : "hint"} role={gh.status === "expired" ? "alert" : undefined}>
                {gh.status === "expired" ? t("gh.errExpired") : t("gh.needConnect")}
              </p>
              <button className="btn primary gh-btn" onClick={() => void gh.connect()} disabled={gh.busy}>
                <GitHubMark size={14} />
                {gh.busy ? t("gh.connecting") : gh.status === "expired" ? t("gh.reconnect") : t("gh.connect")}
              </button>
              {gh.error && (
                <p className="gh-error" role="alert">
                  {gh.error}
                </p>
              )}
            </>
          ) : (
            <>
              {gh.login && <p className="hint">{t("gh.as", { login: gh.login })}</p>}
              <div className="field">
                <label htmlFor="ghp-repo">{t("gh.repo")}</label>
                {repoError ? (
                  <p className="gh-error" role="alert">
                    {repoError}
                  </p>
                ) : repos === null ? (
                  <p className="hint">{t("gh.loadingRepos")}</p>
                ) : (
                  <select
                    id="ghp-repo"
                    className="input"
                    value={chosen}
                    onChange={(e) => setChosen(e.target.value)}
                  >
                    {repos.map((r) => (
                      <option key={r.full_name} value={r.full_name}>
                        {r.full_name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="field">
                <label htmlFor="ghp-branch">{t("gh.branch")}</label>
                {branches === null ? (
                  <p className="hint">{t("gh.loadingBranches")}</p>
                ) : (
                  <select
                    id="ghp-branch"
                    className="input"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                  >
                    {branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="gh-actions">
                {binding && (
                  <button
                    className="btn danger"
                    onClick={() => {
                      saveChatRepo(userId, conversationId, null);
                      onClose();
                    }}
                  >
                    {t("gh.unbind")}
                  </button>
                )}
                <button className="btn" onClick={onClose}>
                  {t("gh.cancel")}
                </button>
                <button
                  className="btn primary"
                  disabled={!chosen || !branch}
                  onClick={() => {
                    saveChatRepo(userId, conversationId, { fullName: chosen, branch });
                    onClose();
                  }}
                >
                  {t("gh.saveProject")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
