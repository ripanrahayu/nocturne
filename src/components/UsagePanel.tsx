import { useEffect, useMemo, useState } from "react";
import { IconRefresh, IconX } from "./Icons";
import { loadSession, fetchUsage, type UsageRow } from "../lib/supabase";
import { getLang, t } from "../lib/i18n";

/**
 * The owner's view of the shared River balance.
 *
 * This exists for one question: is anyone else spending my balance? So the
 * page leads with the answer (who called, how much, did anything get refused)
 * rather than with a table of numbers. Refusals are shown prominently because
 * an attempted call from a stranger is the thing worth noticing.
 */

const DAY = 86_400_000;

function money(n: number) {
  if (!n) return "$0.00";
  if (n < 0.01) return "<$0.01";
  return "$" + n.toFixed(n < 1 ? 4 : 2);
}

function short(n: number) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}

/*
 * "4m ago" in the reader's language. Kept short on purpose: this sits in a row
 * of numbers, and "4 menit yang lalu" would push the row onto a second line.
 */
function when(iso: string) {
  const d = new Date(iso);
  const id = getLang() === "id";
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return id ? "baru saja" : "just now";
  if (mins < 60) return id ? `${mins}m lalu` : `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return id ? `${hrs}j lalu` : `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return id ? `${days}h lalu` : `${days}d ago`;
  return d.toLocaleDateString(id ? "id-ID" : "en-GB", { day: "numeric", month: "short" });
}

interface Props {
  onClose: () => void;
}

export function UsagePanel({ onClose }: Props) {
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const session = loadSession();
      if (!session) {
        setError(t("usage.signIn"));
        setRows([]);
        return;
      }
      setRows(await fetchUsage(session));
    } catch (err) {
      setError((err as Error).message);
      setRows([]);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const stats = useMemo(() => {
    const list = rows ?? [];
    const ok = list.filter((r) => r.status === 200);
    const refused = list.filter((r) => r.status === 403);
    const failed = list.filter((r) => r.status !== 200 && r.status !== 403);

    /*
     * A derailed reply is thrown away before it is read, but it is still
     * billed. Counting it as "spent" made the numbers look absurd (most of
     * the output tokens were nonsense); counting it as "wasted" says what
     * actually happened.
     */
    const kept = ok.filter((r) => !r.discarded);
    const wasted = ok.filter((r) => r.discarded);

    const inputTokens = kept.reduce((a, r) => a + r.input_tokens, 0);
    const outputTokens = kept.reduce((a, r) => a + r.output_tokens, 0);
    const cost = kept.reduce((a, r) => a + Number(r.cost_usd), 0);

    const wastedCost = wasted.reduce((a, r) => a + Number(r.cost_usd), 0);
    const wastedTokens = wasted.reduce((a, r) => a + r.input_tokens + r.output_tokens, 0);

    // Split per day so a spike is obvious against the days around it.
    const byDay = new Map<string, { calls: number; cost: number; tokens: number }>();
    for (const r of kept) {
      const key = new Date(r.created_at).toISOString().slice(0, 10);
      const e = byDay.get(key) ?? { calls: 0, cost: 0, tokens: 0 };
      e.calls += 1;
      e.cost += Number(r.cost_usd);
      e.tokens += r.input_tokens + r.output_tokens;
      byDay.set(key, e);
    }
    const days = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 14);

    const byModel = new Map<string, { calls: number; cost: number }>();
    for (const r of kept) {
      const e = byModel.get(r.model) ?? { calls: 0, cost: 0 };
      e.calls += 1;
      e.cost += Number(r.cost_usd);
      byModel.set(r.model, e);
    }

    return {
      total: list.length,
      calls: kept.length,
      wastedCalls: wasted.length,
      wastedCost,
      wastedTokens,
      refused: refused.length,
      failed: failed.length,
      inputTokens,
      outputTokens,
      cost,
      days,
      models: [...byModel.entries()].sort((a, b) => b[1].calls - a[1].calls),
      recent: list.slice(0, 25),
      maxDayCalls: Math.max(1, ...days.map(([, d]) => d.calls)),
    };
  }, [rows]);

  /*
   * River ids look like "deepseek-ai/DeepSeek-V4.1-Flash". Showing that raw
   * string four times down the page is what made this screen feel cluttered:
   * the vendor prefix is noise, and the model repeats in the list and the log.
   */
  const prettyModel = (id: string) => id.split("/").pop() ?? id;

  /** One model in play? Then the per-row model column adds nothing. */
  const singleModel = stats.models.length === 1;


  const others = useMemo(() => {
    const me = (rows ?? [])[0]?.email;
    return new Set((rows ?? []).map((r) => r.email).filter((e) => e && e !== me));
  }, [rows]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal usage-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={t("usage.title")}
      >
        <header className="usage-head">
          <div>
            <p className="usage-eyebrow">{t("usage.balance")}</p>
            <h2 className="usage-title">{t("usage.title")}</h2>
          </div>
          <div className="usage-head-actions">
            <button
              className="icon-btn"
              onClick={() => void load()}
              disabled={busy}
              title={t("usage.refresh")}
              aria-label={t("usage.refreshAria")}
            >
              <IconRefresh size={16} />
            </button>
            <button className="icon-btn" onClick={onClose} aria-label={t("app.close")}>
              <IconX size={16} />
            </button>
          </div>
        </header>

        {error && <p className="usage-error">{error}</p>}

        {rows === null && <p className="usage-empty">{t("usage.reading")}</p>}

        {rows !== null && (
          <>
            <section className="usage-verdict">
              <span
                className={
                  "usage-dot " + (stats.refused > 0 ? "warn" : stats.calls > 0 ? "good" : "quiet")
                }
              />
              <div>
                {stats.refused > 0 ? (
                  <>
                    <strong>{t("usage.refusedN", { n: stats.refused })}</strong>
                  </>
                ) : stats.calls > 0 ? (
                  <>
                    <strong>{t("usage.onlyYou")}</strong>
                  </>
                ) : (
                  <>
                    <strong>{t("usage.noneYet")}</strong>
                  </>
                )}
              </div>
            </section>

            <section className="usage-cards">
              <div className="usage-card">
                <span className="usage-label">{t("usage.spent")}</span>
                <strong className="usage-value">{money(stats.cost)}</strong>
                <span className="usage-note">{t("usage.calls", { n: stats.calls })}</span>
              </div>
              <div className="usage-card">
                <span className="usage-label">{t("usage.tokens")}</span>
                <strong className="usage-value">{short(stats.inputTokens + stats.outputTokens)}</strong>
                <span className="usage-note">
                  {t("usage.io", { in: short(stats.inputTokens), out: short(stats.outputTokens) })}
                </span>
              </div>
              <div className="usage-card">
                <span className="usage-label">{t("usage.refused")}</span>
                <strong className={"usage-value" + (stats.refused ? " danger" : "")}>
                  {stats.refused}
                </strong>
                <span className="usage-note">
                  {stats.failed > 0 ? t("usage.failedN", { n: stats.failed }) : t("usage.noFailed")}
                </span>
              </div>
              {/*
                Billed, but thrown away before anyone could read it. Shown
                apart from Spent so a run of derailed replies is obvious
                instead of quietly inflating the token count.
              */}
              <div className={"usage-card" + (stats.wastedCalls ? " wasted" : "")}>
                <span className="usage-label">{t("usage.wasted")}</span>
                <strong className={"usage-value" + (stats.wastedCalls ? " danger" : "")}>
                  {money(stats.wastedCost)}
                </strong>
                <span className="usage-note">
                  {stats.wastedCalls
                    ? t("usage.discardedN", { n: stats.wastedCalls, t: short(stats.wastedTokens) })
                    : t("usage.nothingDiscarded")}
                </span>
              </div>
            </section>

            {others.size > 0 && (
              <p className="usage-kicker">
                {t("usage.otherAccounts", { list: [...others].join(", ") })}
              </p>
            )}

            {stats.days.length > 0 && (
              <section className="usage-block">
                <h3>{t("usage.lastTwoWeeks")}</h3>
                <div className="usage-bars">
                  {stats.days.map(([day, d]) => (
                    <div className="usage-bar-row" key={day}>
                      <span className="usage-bar-day">{day.slice(5)}</span>
                      <div className="usage-bar-track">
                        <div
                          className="usage-bar-fill"
                          style={{ width: `${Math.max(4, (d.calls / stats.maxDayCalls) * 100)}%` }}
                        />
                      </div>
                      <span className="usage-bar-meta">
                        {d.calls} · {money(d.cost)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {stats.models.length > 0 && (
              <section className="usage-block">
                <h3>{t("usage.byModel")}</h3>
                <ul className="usage-list">
                  {stats.models.map(([model, m]) => (
                    <li key={model}>
                      <span className="usage-mono">{prettyModel(model)}</span>
                      <span className="usage-list-meta">
                        {m.calls} · {money(m.cost)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {stats.recent.length > 0 && (
              <section className="usage-block">
                <h3>{t("usage.recent")}</h3>
                <ul className="usage-log">
                  {stats.recent.map((r) => (
                    <li key={r.id} className={r.status === 403 ? "refused" : r.status === 200 ? "" : "failed"}>
                      <span className="usage-log-status">{r.status}</span>
                      {!singleModel && (
                        <span className="usage-log-model">{prettyModel(r.model)}</span>
                      )}
                      <span className="usage-log-tokens">
                        {r.input_tokens + r.output_tokens > 0
                          ? `${short(r.input_tokens)}→${short(r.output_tokens)}`
                          : "—"}
                      </span>
                      <span className="usage-log-time">{when(r.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <p className="usage-foot">{t("usage.foot")}</p>
          </>
        )}
      </div>
    </div>
  );
}

export { DAY };
