import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { t } from "../lib/i18n";
import type { AuthRoute } from "../lib/authRoute";
import { FREE_LIMIT } from "../lib/sync";

interface Props {
  onNavigate: (to: AuthRoute) => void;
}

const SECTIONS = [
  { id: "fitur", key: "lp.nav.features" },
  { id: "harga", key: "lp.nav.pricing" },
  { id: "dokumen", key: "lp.nav.docs" },
  { id: "blog", key: "lp.nav.blog" },
] as const;

function canAnimate(): boolean {
  if (typeof IntersectionObserver === "undefined") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

/** Marks `.lp-reveal` elements as visible once they scroll into view. */
function useReveal(root: React.RefObject<HTMLElement>, enabled: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    el.querySelectorAll(".lp-reveal").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [root, enabled]);
}

export function Logo({ onClick }: { onClick?: () => void }) {
  const inner = (
    <>
      <span className="login-mark" aria-hidden="true">
        N
      </span>
      <span className="login-name">Nocturne</span>
    </>
  );
  return onClick ? (
    <button type="button" className="lp-logo" onClick={onClick} aria-label={t("lp.home")}>
      {inner}
    </button>
  ) : (
    <span className="lp-logo">{inner}</span>
  );
}

export function Landing({ onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [animate] = useState(canAnimate);
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useReveal(rootRef, animate);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (headRef.current && !headRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function scrollTo(id: string, e: MouseEvent) {
    e.preventDefault();
    setOpen(false);
    const el = document.getElementById(id);
    el?.scrollIntoView?.({ behavior: animate ? "smooth" : "auto", block: "start" });
  }

  function go(to: AuthRoute, e: MouseEvent) {
    e.preventDefault();
    setOpen(false);
    onNavigate(to);
  }

  const delay = (ms = 0): React.CSSProperties | undefined => (ms ? { transitionDelay: `${ms}ms` } : undefined);

  const features: [string, string][] = [
    ["lp.f1.title", "lp.f1.body"],
    ["lp.f2.title", "lp.f2.body"],
    ["lp.f3.title", "lp.f3.body"],
    ["lp.f4.title", "lp.f4.body"],
    ["lp.f5.title", "lp.f5.body"],
    ["lp.f6.title", "lp.f6.body"],
  ];

  return (
    <div className={`lp${animate ? " lp-anim" : ""}`} ref={rootRef}>
      <div className="lp-glow" aria-hidden="true" />

      <header className="lp-header" ref={headRef}>
        <div className="lp-header-in">
          <Logo onClick={() => onNavigate("/")} />
          <button
            ref={btnRef}
            type="button"
            className={`lp-burger${open ? " open" : ""}`}
            aria-label={open ? t("lp.menuClose") : t("lp.menu")}
            aria-expanded={open}
            aria-controls="lp-menu"
            onClick={() => setOpen((v) => !v)}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
        {open && (
          <nav id="lp-menu" className="lp-menu" aria-label={t("lp.menu")}>
            {SECTIONS.map((s) => (
              <a key={s.id} href={`#${s.id}`} onClick={(e) => scrollTo(s.id, e)}>
                {t(s.key)}
              </a>
            ))}
            <hr />
            <a href="/masuk" onClick={(e) => go("/masuk", e)}>
              {t("lp.nav.signin")}
            </a>
            <a href="/daftar" className="lp-menu-start" onClick={(e) => go("/daftar", e)}>
              {t("lp.nav.start")}
            </a>
          </nav>
        )}
      </header>

      <main>
        <section className="lp-hero">
          <span className="login-mark lp-hero-mark lp-in" style={{ ["--d" as string]: "0ms" }} aria-hidden="true">
            N
          </span>
          <h1 className="lp-hero-name lp-in" style={{ ["--d" as string]: "90ms" }}>
            Nocturne
          </h1>
          <p className="lp-hero-tag lp-in" style={{ ["--d" as string]: "180ms" }}>
            {t("lp.tagline")}
          </p>
          <p className="lp-hero-body lp-in" style={{ ["--d" as string]: "270ms" }}>
            {t("lp.heroBody")}
          </p>
          <div className="lp-hero-cta lp-in" style={{ ["--d" as string]: "360ms" }}>
            <a href="/daftar" className="lp-btn lp-btn-primary" onClick={(e) => go("/daftar", e)}>
              {t("lp.ctaStart")}
            </a>
            <a href="/masuk" className="lp-btn lp-btn-ghost" onClick={(e) => go("/masuk", e)}>
              {t("lp.ctaSignin")}
            </a>
          </div>
        </section>

        <Section id="fitur" title={t("lp.features.title")} sub={t("lp.features.sub")}>
          <div className="lp-grid">
            {features.map(([title, body], i) => (
              <article key={title} className="lp-card lp-reveal" style={delay((i % 3) * 70)}>
                <h3>{t(title)}</h3>
                <p>{t(body)}</p>
              </article>
            ))}
          </div>
        </Section>

        <Section id="harga" title={t("lp.pricing.title")} sub={t("lp.pricing.sub")}>
          <div className="lp-grid lp-grid-2">
            <article className="lp-card lp-plan lp-reveal" style={delay()}>
              <h3>{t("lp.free.name")}</h3>
              <p className="lp-price">{t("lp.free.price")}</p>
              <ul>
                <li>{t("lp.free.1")}</li>
                <li>{t("lp.free.2")}</li>
                <li>{t("lp.free.3", { n: FREE_LIMIT })}</li>
              </ul>
            </article>
            <article className="lp-card lp-plan lp-plan-pro lp-reveal" style={delay(80)}>
              <h3>{t("lp.pro.name")}</h3>
              <p className="lp-price lp-price-soon">{t("lp.pro.price")}</p>
              <ul>
                <li>{t("lp.pro.1")}</li>
                <li>{t("lp.pro.2")}</li>
              </ul>
            </article>
          </div>
        </Section>

        <Section id="dokumen" title={t("lp.docs.title")} sub={t("lp.docs.sub")}>
          <ol className="lp-steps">
            {[1, 2, 3].map((n) => (
              <li key={n} className="lp-card lp-step lp-reveal" style={delay((n - 1) * 70)}>
                <span className="lp-step-n">{n}</span>
                <div>
                  <h3>{t(`lp.docs.${n}.title`)}</h3>
                  <p>{t(`lp.docs.${n}.body`)}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="lp-note lp-reveal">{t("lp.docs.note")}</p>
        </Section>

        <Section id="blog" title={t("lp.blog.title")} sub={t("lp.blog.sub")}>
          <div className="lp-grid">
            {[1, 2, 3].map((n) => (
              <article key={n} className="lp-card lp-reveal" style={delay((n - 1) * 70)}>
                <time className="lp-date">{t("lp.blog.date")}</time>
                <h3>{t(`lp.blog.${n}.title`)}</h3>
                <p>{t(`lp.blog.${n}.body`)}</p>
              </article>
            ))}
          </div>
        </Section>

        <section className="lp-final lp-reveal">
          <h2>{t("lp.final.title")}</h2>
          <p>{t("lp.final.body")}</p>
          <a href="/daftar" className="lp-btn lp-btn-primary" onClick={(e) => go("/daftar", e)}>
            {t("lp.ctaStart")}
          </a>
        </section>
      </main>

      <footer className="lp-footer">{t("lp.footer")}</footer>
    </div>
  );
}

function Section({
  id,
  title,
  sub,
  children,
}: {
  id: string;
  title: string;
  sub: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="lp-section">
      <div className="lp-reveal">
        <h2>{title}</h2>
        <p className="lp-sub">{sub}</p>
      </div>
      {children}
    </section>
  );
}
