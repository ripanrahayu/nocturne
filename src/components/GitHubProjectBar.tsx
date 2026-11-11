import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { GitHubError, listBranches, listRepos, useGitHub, type GitHubRepo } from "../lib/github";
import { currentUserId } from "../lib/supabase";
import { GitHubMark } from "./GitHubConnect";
import { IconBranch, IconChevron, IconSearch } from "./Icons";

export interface ProjectValue {
  repo: string;
  branch: string;
}

interface Props {
  value: ProjectValue | null;
  onChange: (value: ProjectValue | null) => void;
}

/* One repo list per token for the page's lifetime; the bar fetches only when opened. */
const repoCache = new Map<string, GitHubRepo[]>();

type Open = null | "project" | "branch";

/** Compact bottom bar of the chat: project, branch, and search. */
export function GitHubProjectBar({ value, onChange }: Props) {
  const gh = useGitHub(currentUserId());
  const [open, setOpen] = useState<Open>(null);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const connected = gh.status === "ok" || gh.status === "checking";

  useEffect(() => {
    if (open !== "project" || !gh.token) return;
    const cached = repoCache.get(gh.token);
    if (cached) {
      setRepos(cached);
      return;
    }
    let live = true;
    setError(null);
    listRepos(gh.token)
      .then((list) => {
        if (!live) return;
        repoCache.set(gh.token!, list);
        setRepos(list);
      })
      .catch((err) => {
        if (!live) return;
        if (err instanceof GitHubError && err.needsReconnect) gh.markExpired();
        setError((err as Error).message);
      });
    return () => {
      live = false;
    };
  }, [open, gh.token, gh]);

  useEffect(() => {
    if (open !== "branch" || !gh.token || !value) return;
    let live = true;
    setBranches(null);
    setError(null);
    listBranches(gh.token, value.repo)
      .then((list) => live && setBranches(list))
      .catch((err) => {
        if (!live) return;
        if (err instanceof GitHubError && err.needsReconnect) gh.markExpired();
        setError((err as Error).message);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, gh.token, value?.repo]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  useEffect(() => {
    if (open === "project") search.current?.focus();
    else setQuery("");
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (repos ?? []).filter((r) => !q || r.full_name.toLowerCase().includes(q));
  }, [repos, query]);

  function openProject() {
    if (!connected) {
      void gh.connect();
      return;
    }
    setOpen((o) => (o === "project" ? null : "project"));
  }

  function choose(r: GitHubRepo) {
    onChange({ repo: r.full_name, branch: r.default_branch || "main" });
    setOpen(null);
  }

  const projectLabel = !connected
    ? gh.status === "expired"
      ? t("gh.barReconnect")
      : t("gh.barConnect")
    : (value?.repo ?? t("gh.selectProject"));

  return (
    <div className="gh-bar" ref={root}>
      <button
        type="button"
        className={`gh-chip gh-chip-project${value ? " set" : ""}`}
        onClick={openProject}
        aria-haspopup="dialog"
        aria-expanded={open === "project"}
        aria-label={t("gh.projectTarget")}
        disabled={gh.busy}
      >
        <GitHubMark size={13} />
        <span className="gh-chip-text">{projectLabel}</span>
        {connected && <IconChevron size={12} />}
      </button>
      {value && connected && (
        <button
          type="button"
          className="gh-chip gh-chip-branch"
          onClick={() => setOpen((o) => (o === "branch" ? null : "branch"))}
          aria-haspopup="listbox"
          aria-expanded={open === "branch"}
          aria-label={t("gh.branchPick")}
        >
          <IconBranch size={13} />
          <span className="gh-chip-text">{value.branch}</span>
          <IconChevron size={12} />
        </button>
      )}
      {connected && (
        <button
          type="button"
          className="gh-chip gh-chip-search"
          onClick={() => {
            setOpen("project");
            search.current?.focus();
          }}
          aria-label={t("gh.searchRepos")}
          title={t("gh.searchRepos")}
        >
          <IconSearch size={14} />
        </button>
      )}

      {open === "project" && (
        <div className="gh-pop" role="dialog" aria-label={t("gh.selectProject")}>
          <input
            ref={search}
            className="gh-pop-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("gh.searchRepos")}
            aria-label={t("gh.searchRepos")}
            spellCheck={false}
            autoCapitalize="none"
          />
          <div className="gh-pop-list" role="listbox" aria-label={t("gh.selectProject")}>
            {error ? (
              <p className="gh-error" role="alert">
                {error}
              </p>
            ) : !repos ? (
              <p className="hint">{t("gh.loadingRepos")}</p>
            ) : shown.length === 0 ? (
              <p className="hint">{repos.length === 0 ? t("gh.noRepos") : t("gh.noMatch")}</p>
            ) : (
              shown.map((r) => (
                <button
                  type="button"
                  key={r.full_name}
                  role="option"
                  aria-selected={r.full_name === value?.repo}
                  className={`gh-pop-item${r.full_name === value?.repo ? " on" : ""}`}
                  onClick={() => choose(r)}
                >
                  <span className="gh-chip-text">{r.full_name}</span>
                  {r.private && <span className="gh-pop-tag">{t("gh.privateShort")}</span>}
                </button>
              ))
            )}
          </div>
          {value && (
            <button
              type="button"
              className="gh-pop-clear"
              onClick={() => {
                onChange(null);
                setOpen(null);
              }}
            >
              {t("gh.clear")}
            </button>
          )}
        </div>
      )}

      {open === "branch" && value && (
        <div className="gh-pop gh-pop-branch" role="dialog" aria-label={t("gh.branchPick")}>
          <div className="gh-pop-list" role="listbox" aria-label={t("gh.branchPick")}>
            {error ? (
              <p className="gh-error" role="alert">
                {error}
              </p>
            ) : !branches ? (
              <p className="hint">{t("gh.loadingBranches")}</p>
            ) : branches.length === 0 ? (
              <p className="hint">{t("gh.noBranches")}</p>
            ) : (
              branches.map((b) => (
                <button
                  type="button"
                  key={b}
                  role="option"
                  aria-selected={b === value.branch}
                  className={`gh-pop-item${b === value.branch ? " on" : ""}`}
                  onClick={() => {
                    onChange({ repo: value.repo, branch: b });
                    setOpen(null);
                  }}
                >
                  <span className="gh-chip-text">{b}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
