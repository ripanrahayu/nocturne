import { useEffect, useRef } from "react";
import { effortOptions, modelInfo, type EffortLevel } from "../lib/providers";
import { t } from "../lib/i18n";
import { IconCheck, IconSpark, IconX } from "./Icons";

interface Props {
  open: boolean;
  model: string;
  models: string[];
  effort: string;
  narrow: boolean;
  onPickModel: (model: string) => void;
  onPickEffort: (level: EffortLevel) => void;
  onClose: () => void;
}

/**
 * Model and effort, chosen from the composer instead of the top bar.
 *
 * Two reasons it moved down here. The top bar was carrying model, effort,
 * project, share, artifacts and account, and on a phone that is a row that
 * wraps or overlaps. And this is the one control you want while typing: the
 * thumb is already at the composer, so a sheet from there is one tap instead of
 * a reach to the far top of the screen.
 *
 * A sheet rather than a select element because a native picker cannot show a
 * description per model, and choosing between "V4.1 Flash" and "Kimi K3.1 Pro"
 * without knowing which reads images or which is fast is guesswork.
 */
export function ModelSheet({
  open,
  model,
  models,
  effort,
  narrow,
  onPickModel,
  onPickEffort,
  onClose,
}: Props) {
  const sheet = useRef<HTMLDivElement>(null);

  /* Escape closes it, the way every other surface in the app behaves. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const levels = effortOptions(model);
  const current = modelInfo(model);

  return (
    <div
      className="sheet-scrim"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      ref={sheet}
    >
      <div className={`sheet${narrow ? " sheet-mobile" : ""}`} role="dialog" aria-modal="true">
        <div className="sheet-head">
          <span>{t("model.sheetTitle")}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t("lib.done")}>
            <IconX size={16} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="sheet-group-label">{t("model.groupModel")}</div>
          {models.map((m) => {
            const info = modelInfo(m);
            const active = m === model;
            return (
              <button
                key={m}
                className={`sheet-row${active ? " active" : ""}`}
                onClick={() => onPickModel(m)}
                aria-pressed={active}
              >
                <span className="sheet-check" aria-hidden="true">
                  {active ? <IconCheck size={14} /> : null}
                </span>
                <span className="sheet-text">
                  <span className="sheet-name">
                    {narrow ? info.short ?? info.label : info.label}
                  </span>
                  {/* One line, in plain words. Feature lists belong in docs. */}
                  {info.note && (
                    <span className="sheet-note">{t(`mnote.${m}`) === `mnote.${m}` ? info.note : t(`mnote.${m}`)}</span>
                  )}
                </span>
              </button>
            );
          })}

          {levels && (
            <>
              <div className="sheet-group-label" style={{ marginTop: 14 }}>
                {t("model.groupMode")}
              </div>
              <div className="effort-choices">
                {levels.map((opt) => (
                  <button
                    key={opt.level}
                    className={`effort-choice${opt.level === effort ? " active" : ""}`}
                    onClick={() => onPickEffort(opt.level)}
                    aria-pressed={opt.level === effort}
                  >
                    <IconSpark size={12} />
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="hint" style={{ margin: "8px 2px 0" }}>
                {current.effortHint
                  ? t(`ehint.${model}`) === `ehint.${model}`
                    ? current.effortHint
                    : t(`ehint.${model}`)
                  : t("model.effortHintDefault")}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
