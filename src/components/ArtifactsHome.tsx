import { t } from "../lib/i18n";
import type { Artifact } from "../lib/artifact";
import { IconArtifact } from "./Icons";

export interface ArtifactEntry {
  artifact: Artifact;
  chatId: string;
  chatTitle: string;
}

/**
 * The Artifacts tab: every artifact from every chat in one list, newest
 * chat first. Opening one jumps to its chat with the preview panel up —
 * the panel keeps its own preview, push and delete tools.
 */
export function ArtifactsHome({
  entries,
  onOpen,
}: {
  entries: ArtifactEntry[];
  onOpen: (entry: ArtifactEntry) => void;
}) {
  return (
    <section className="artifacts-home" aria-label={t("nav.artifacts")}>
      <div className="page-scroll">
        <h1 className="page-title">{t("nav.artifacts")}</h1>
        <p className="page-sub">{t("dash.artifactsSub")}</p>
        {entries.length === 0 ? (
          <p className="dash-empty">{t("dash.artifactsEmpty")}</p>
        ) : (
          <ul className="dash-list">
            {entries.map((e) => (
              <li key={`${e.chatId}:${e.artifact.id}`} className="dash-row">
                <button className="dash-row-main" onClick={() => onOpen(e)}>
                  <span className="dash-row-title">
                    <IconArtifact size={14} />
                    {e.artifact.title || e.artifact.lang || "—"}
                  </span>
                  <span className="dash-row-status">{t("dash.fromChat", { title: e.chatTitle })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
