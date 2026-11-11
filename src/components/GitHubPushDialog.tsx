import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import {
  createRepo,
  GitHubError,
  listBranches,
  listRepos,
  normalizePath,
  pushFile,
  repoNameFrom,
  suggestFileName,
  useGitHub,
  type GitHubRepo,
} from "../lib/github";
import { currentUserId } from "../lib/supabase";
import { GitHubMark } from "./GitHubConnect";
import { IconX } from "./Icons";

export interface PushTarget {
  repo: string;
  branch: string;
}

interface Props {
  title: string;
  /** the text committed to the file */
  content: string;
  /** suggested repo-relative path, editable in the dialog */
  defaultPath: string;
  /** the chat's remembered project; preselected when given */
  defaultTarget?: PushTarget | null;
  onClose: () => void;
  /** called after a successful push so the chat can remember the target */
  onTargetChange?: (target: PushTarget) => void;
}

type Result =
  | { ok: true; repoUrl: string; fileUrl: string | null; created: boolean; path: string; branch: string }
  | { ok: false; message: string };

/**
 * Push one file (an artifact, a code block, a reply) to GitHub: into a project
 * the user already has — on a chosen branch — or into a new repository.
 */
export function GitHubPushDialog({ title, content, defaultPath, defaultTarget, onClose, onTargetChange }: Props) {
  const userId = currentUserId();
  const gh = useGitHub(userId);
  const [target, setTarget] = useState<"new" | "existing">(defaultTarget ? "existing" : "new");
  const [name, setName] = useState(() => repoNameFrom(title));
  const [isPrivate, setIsPrivate] = useState(false);
  const [path, setPath] = useState(defaultPath || suggestFileName("", content));
  const [customMessage, setCustomMessage] = useState<string | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [chosen, setChosen] = useState(defaultTarget?.repo ?? "");
  const [branches, setBranches] = useState<{ repo: string; list: string[] } | null>(null);
  const [branch, setBranch] = useState("");
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const ready = gh.status === "ok" || gh.status === "checking";
  const cleanPath = normalizePath(path);
  const message = customMessage ?? t("gh.commitMessageFile", { path: cleanPath || path });

  useEffect(() => {
    if (target !== "existing" || !gh.token || repos) return;
    let live = true;
    listRepos(gh.token)
      .then((list) => {
        if (!live) return;
        setRepos(list);
        setChosen((c) => (c && list.some((r) => r.full_name === c) ? c : list[0]?.full_name ?? ""));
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

  useEffect(() => {
    if (target !== "existing" || !gh.token || !chosen || !repos) return;
    const repo = repos.find((r) => r.full_name === chosen);
    if (!repo) return;
    let live = true;
    setBranches(null);
    listBranches(gh.token, chosen)
      .catch(() => [repo.default_branch])
      .then((list) => {
        if (!live) return;
        setBranches({ repo: chosen, list });
        setBranch((cur) => {
          if (cur && list.includes(cur)) return cur;
          if (defaultTarget?.repo === chosen && list.includes(defaultTarget.branch)) return defaultTarget.branch;
          if (list.includes(repo.default_branch)) return repo.default_branch;
          return list[0] ?? "";
        });
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, gh.token, chosen, repos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const branchList = branches?.repo === chosen ? branches.list : null;

  async function push() {
    if (!gh.token) return;
    setWorking(true);
    setResult(null);
    try {
      let fullName: string;
      let repoUrl: string;
      let created = false;
      let usedBranch: string | undefined;
      let defaultBranch: string;
      if (target === "new") {
        const repoName = repoNameFrom(name);
        const repo = await createRepo(gh.token, repoName, isPrivate, t("gh.repoDescription", { title }));
        fullName = repo.full_name;
        repoUrl = repo.html_url;
        defaultBranch = repo.default_branch || "main";
        created = true;
      } else {
        const repo = repos?.find((r) => r.full_name === chosen);
        if (!repo) throw new Error(t("gh.pickRepo"));
        fullName = repo.full_name;
        repoUrl = repo.html_url;
        defaultBranch = repo.default_branch;
        usedBranch = branch || undefined;
      }
      const out = await pushFile(gh.token, fullName, { path: cleanPath, content, message, branch: usedBranch });
      const finalBranch = usedBranch ?? defaultBranch;
      setResult({ ok: true, repoUrl, fileUrl: out.fileUrl, created, path: out.path, branch: finalBranch });
      onTargetChange?.({ repo: fullName, branch: finalBranch });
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
          <p className="hint gh-push-what">{t("gh.pushWhatFile", { title })}</p>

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
                <strong>
                  {result.created
                    ? t("gh.doneNewFile", { path: result.path })
                    : t("gh.doneExistingFile", { path: result.path, branch: result.branch })}
                </strong>
              </p>
              <a href={result.repoUrl} target="_blank" rel="noreferrer noopener" className="gh-repo-link">
                {result.repoUrl.replace("https://", "")}
              </a>
              {result.fileUrl && (
                <a href={result.fileUrl} target="_blank" rel="noreferrer noopener" className="hint">
                  {t("gh.viewFileNamed", { path: result.path })}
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
                {path.trim() && !cleanPath && <div className="gh-error">{t("gh.errPath")}</div>}
              </div>

              <div className="gh-targets" role="radiogroup" aria-label={t("gh.target")}>
                <label className={`gh-target${target === "existing" ? " on" : ""}`}>
                  <input
                    type="radio"
                    name="gh-target"
                    checked={target === "existing"}
                    onChange={() => setTarget("existing")}
                  />
                  {t("gh.existingRepo")}
                </label>
                <label className={`gh-target${target === "new" ? " on" : ""}`}>
                  <input type="radio" name="gh-target" checked={target === "new"} onChange={() => setTarget("new")} />
                  {t("gh.newRepo")}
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
                  <div className="hint">{t("gh.newRepoBranch")}</div>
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
                    <>
                      <select id="gh-repo" className="input" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                        {repos.map((r) => (
                          <option key={r.full_name} value={r.full_name}>
                            {r.full_name}
                            {r.private ? ` · ${t("gh.privateShort")}` : ""}
                          </option>
                        ))}
                      </select>
                      <label htmlFor="gh-branch" className="gh-sublabel">
                        {t("gh.branch")}
                      </label>
                      {!branchList ? (
                        <div className="hint">{t("gh.loadingBranches")}</div>
                      ) : branchList.length === 0 ? (
                        <div className="hint">{t("gh.newRepoBranch")}</div>
                      ) : (
                        <select
                          id="gh-branch"
                          className="input"
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                        >
                          {branchList.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      )}
                    </>
                  )}
                  <div className="hint">{t("gh.overwriteFile", { path: cleanPath || path })}</div>
                </div>
              )}

              <div className="field">
                <label htmlFor="gh-message">{t("gh.commitMsg")}</label>
                <input
                  id="gh-message"
                  className="input"
                  value={message}
                  onChange={(e) => setCustomMessage(e.target.value)}
                />
              </div>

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
                    !message.trim() ||
                    (target === "new" ? !repoNameFrom(name) : !chosen || !repos?.length || !branchList)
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
