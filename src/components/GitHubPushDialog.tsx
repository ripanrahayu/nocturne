import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import {
  cleanPushPath,
  createRepo,
  GitHubError,
  listBranches,
  listRepos,
  pushFile,
  repoNameFrom,
  useGitHub,
  type ChatRepoBinding,
  type GitHubRepo,
} from "../lib/github";
import { currentUserId } from "../lib/supabase";
import { GitHubMark } from "./GitHubConnect";
import { IconX } from "./Icons";

interface Props {
  title: string;
  /** the text committed to the repository */
  content: string;
  /** where it lands unless the user edits the path: index.html, snippet.py, … */
  defaultPath: string;
  onClose: () => void;
  /** the chat's bound project, if any: the dialog opens on it */
  initial?: ChatRepoBinding | null;
}

type Result =
  | { ok: true; repoUrl: string; fileUrl: string | null; created: boolean; path: string }
  | { ok: false; message: string };

/**
 * Push one thing from a chat to GitHub — an artifact, a code block, a whole
 * reply: into a new repository named after it, or into one the user already
 * has, at the path and (for existing repos) the branch they pick.
 */
export function GitHubPushDialog({ title, content, defaultPath, onClose, initial }: Props) {
  const userId = currentUserId();
  const gh = useGitHub(userId);
  const [target, setTarget] = useState<"new" | "existing">(initial ? "existing" : "new");
  const [name, setName] = useState(() => repoNameFrom(title));
  const [isPrivate, setIsPrivate] = useState(false);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [chosen, setChosen] = useState("");
  const [path, setPath] = useState(defaultPath);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState("");
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const cleanPath = cleanPushPath(path);

  const ready = gh.status === "ok" || gh.status === "checking";

  useEffect(() => {
    if (target !== "existing" || !gh.token || repos) return;
    let live = true;
    listRepos(gh.token)
      .then((list) => {
        if (!live) return;
        setRepos(list);
        if (list[0]) {
          setChosen((c) =>
            c || (initial && list.some((r) => r.full_name === initial.fullName)
              ? initial.fullName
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
  }, [target, gh.token, repos, gh]);

  /* Branches of the chosen repository; a failed listing falls back to the
   * default branch alone, so a push is never blocked by the picker. */
  useEffect(() => {
    if (target !== "existing" || !gh.token || !chosen) return;
    const repo = repos?.find((r) => r.full_name === chosen);
    if (!repo) return;
    let live = true;
    setBranches(null);
    setBranch("");
    listBranches(gh.token, chosen)
      .then((list) => {
        if (!live) return;
        setBranches(list);
        const preferred = initial && chosen === initial.fullName ? initial.branch : null;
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
  }, [target, chosen, gh.token, repos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function push() {
    if (!gh.token) return;
    setWorking(true);
    setResult(null);
    try {
      let fullName: string;
      let repoUrl: string;
      let created = false;
      if (target === "new") {
        const repoName = repoNameFrom(name);
        const repo = await createRepo(gh.token, repoName, isPrivate, t("gh.repoDescription", { title }));
        fullName = repo.full_name;
        repoUrl = repo.html_url;
        created = true;
      } else {
        const repo = repos?.find((r) => r.full_name === chosen);
        if (!repo) throw new Error(t("gh.pickRepo"));
        fullName = repo.full_name;
        repoUrl = repo.html_url;
      }
      const out = await pushFile(
        gh.token,
        fullName,
        cleanPath,
        content,
        t("gh.commitMessage", { title }),
        created ? undefined : branch || undefined,
      );
      setResult({ ok: true, repoUrl, fileUrl: out.fileUrl, created, path: cleanPath });
    } catch (err) {
      if (err instanceof GitHubError && err.needsReconnect) gh.markExpired();
      setResult({ ok: false, message: (err as Error).message });
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal gh-push"
        role="dialog"
        aria-modal="true"
        aria-label={t("gh.push")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>
            <GitHubMark size={16} /> {t("gh.push")}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label={t("art.close")}>
            <IconX size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p className="hint gh-push-what">{t("gh.pushWhat", { title, path: cleanPath || defaultPath })}</p>

          {!userId ? (
            <p className="gh-error" role="alert">
              {t("gh.errSignedOut")}
            </p>
          ) : gh.status === "none" || gh.status === "expired" ? (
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
          ) : result?.ok ? (
            <div className="gh-success" role="status">
              <p>
                <strong>{result.created ? t("gh.doneNew", { path: result.path }) : t("gh.doneExisting", { path: result.path })}</strong>
              </p>
              <a href={result.repoUrl} target="_blank" rel="noreferrer noopener" className="gh-repo-link">
                {result.repoUrl.replace("https://", "")}
              </a>
              {result.fileUrl && (
                <a href={result.fileUrl} target="_blank" rel="noreferrer noopener" className="hint">
                  {t("gh.viewFile")}
                </a>
              )}
              <div className="gh-actions">
                <button className="btn primary" onClick={onClose}>
                  {t("gh.close")}
                </button>
              </div>
            </div>
          ) : (
            <>
              {gh.login && <p className="hint">{t("gh.as", { login: gh.login })}</p>}
              <div className="field">
                <label htmlFor="gh-path">{t("gh.filePath")}</label>
                <input
                  id="gh-path"
                  className="input mono"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  spellCheck={false}
                  autoCapitalize="none"
                />
              </div>
              <div className="gh-targets" role="radiogroup" aria-label={t("gh.target")}>
                <label className={`gh-target${target === "new" ? " on" : ""}`}>
                  <input type="radio" name="gh-target" checked={target === "new"} onChange={() => setTarget("new")} />
                  {t("gh.newRepo")}
                </label>
                <label className={`gh-target${target === "existing" ? " on" : ""}`}>
                  <input
                    type="radio"
                    name="gh-target"
                    checked={target === "existing"}
                    onChange={() => setTarget("existing")}
                  />
                  {t("gh.existingRepo")}
                </label>
              </div>

              {target === "new" ? (
                <>
                  <div className="field">
                    <label htmlFor="gh-name">{t("gh.repoName")}</label>
                    <input
                      id="gh-name"
                      className="input mono"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      spellCheck={false}
                      autoCapitalize="none"
                    />
                    {repoNameFrom(name) !== name && (
                      <div className="hint">{t("gh.willBe", { name: repoNameFrom(name) })}</div>
                    )}
                  </div>
                  <label className="gh-check">
                    <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
                    {t("gh.private")}
                  </label>
                </>
              ) : (
                <div className="field">
                  <label htmlFor="gh-repo">{t("gh.repo")}</label>
                  {repoError ? (
                    <p className="gh-error" role="alert">
                      {repoError}
                    </p>
                  ) : !repos ? (
                    <div className="hint">{t("gh.loadingRepos")}</div>
                  ) : repos.length === 0 ? (
                    <div className="hint">{t("gh.noRepos")}</div>
                  ) : (
                    <select id="gh-repo" className="input" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                      {repos.map((r) => (
                        <option key={r.full_name} value={r.full_name}>
                          {r.full_name}
                          {r.private ? ` · ${t("gh.privateShort")}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                  {repos && chosen && (
                    <div className="field">
                      <label htmlFor="gh-branch">{t("gh.branch")}</label>
                      {branches === null ? (
                        <div className="hint">{t("gh.loadingBranches")}</div>
                      ) : branches.length === 0 ? (
                        <div className="hint">{repos.find((r) => r.full_name === chosen)?.default_branch}</div>
                      ) : (
                        <select id="gh-branch" className="input" value={branch} onChange={(e) => setBranch(e.target.value)}>
                          {branches.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                  <div className="hint">{t("gh.overwrite")}</div>
                </div>
              )}

              {result && !result.ok && (
                <p className="gh-error" role="alert">
                  {result.message}
                </p>
              )}

              <div className="gh-actions">
                <button className="btn ghost" onClick={onClose}>
                  {t("gh.cancel")}
                </button>
                <button
                  className="btn primary"
                  onClick={() => void push()}
                  disabled={
                    working ||
                    !ready ||
                    !cleanPath ||
                    (target === "new" ? !repoNameFrom(name) : !chosen || !repos?.length)
                  }
                >
                  {working ? t("gh.pushing") : t("gh.pushNow")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
