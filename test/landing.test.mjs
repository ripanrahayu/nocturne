// Signed-out flow: landing page, hamburger menu, Oxion-style login/signup.
import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const settings = (external) => (href) =>
  href.includes("/auth/v1/settings")
    ? new Response(JSON.stringify({ external, disable_signup: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    : null;

/* ------------------------------ landing at "/" ------------------------- */
{
  console.log("\nlanding");
  const t = await boot({ login: true, lang: "id" });
  const d = t.dom.window.document;
  ok("signed-out visitors see the landing page at /", !!d.querySelector(".lp"));
  ok("not the login card", !d.querySelector(".login-card"));
  ok("hero shows the logo mark", !!d.querySelector(".lp-hero .login-mark"));
  ok("hero names Nocturne", /Nocturne/.test(d.querySelector(".lp-hero h1")?.textContent ?? ""));
  ok("hero has the tagline", /Asisten AI yang tenang/.test(d.querySelector(".lp-hero-tag")?.textContent ?? ""));
  ok("sections exist", ["fitur", "harga", "dokumen", "blog"].every((id) => d.getElementById(id)));
  ok("free tier mentions the real sync limit", /100 chat/.test(d.getElementById("harga")?.textContent ?? ""));

  const burger = d.querySelector(".lp-burger");
  ok("hamburger exists", !!burger);
  ok("menu is closed at first", !d.querySelector(".lp-menu") && burger.getAttribute("aria-expanded") === "false");
  t.click(burger);
  await t.wait(50);
  const links = [...d.querySelectorAll(".lp-menu a")].map((a) => a.textContent.trim());
  ok("hamburger opens a menu with 6 links", links.length === 6, JSON.stringify(links));
  ok(
    "links are Fitur, Harga, Dokumen, Blog, Masuk, Mulai",
    links.join("|") === "Fitur|Harga|Dokumen|Blog|Masuk|Mulai",
    links.join("|"),
  );
  ok("aria-expanded is true while open", burger.getAttribute("aria-expanded") === "true");
  ok("aria-controls points at the menu", burger.getAttribute("aria-controls") === d.querySelector(".lp-menu")?.id);

  d.dispatchEvent(new t.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await t.wait(50);
  ok("Escape closes the menu", !d.querySelector(".lp-menu"));

  t.click(burger);
  await t.wait(30);
  d.body.dispatchEvent(new t.dom.window.Event("pointerdown", { bubbles: true }));
  await t.wait(30);
  ok("tapping outside closes the menu", !d.querySelector(".lp-menu"));

  t.click(burger);
  await t.wait(30);
  t.click(d.querySelector('.lp-menu a[href="#harga"]'));
  await t.wait(30);
  ok("a section link closes the menu", !d.querySelector(".lp-menu"));
  ok("and leaves the URL on /", t.dom.window.location.pathname === "/" && t.dom.window.location.hash === "");

  t.click(burger);
  await t.wait(30);
  t.click(d.querySelector('.lp-menu a[href="/masuk"]'));
  await t.wait(50);
  ok("Masuk opens the login form", !!d.querySelector(".login-card") && t.dom.window.location.pathname === "/masuk");
  ok("login has 2 fields", d.querySelectorAll(".login-field input").length === 2);

  t.dom.window.history.back();
  await t.wait(80);
  ok("browser back returns to the landing page", !!d.querySelector(".lp"));

  t.click(d.querySelector(".lp-hero-cta a.lp-btn-primary"));
  await t.wait(50);
  ok("Mulai gratis opens the signup form", t.dom.window.location.pathname === "/daftar");
  ok("signup has email, password and confirmation", d.querySelectorAll(".login-field input").length === 3);
}

/* ------------------------ English / Mulai via menu --------------------- */
{
  const t = await boot({ login: true, lang: "en" });
  const d = t.dom.window.document;
  t.click(d.querySelector(".lp-burger"));
  await t.wait(30);
  const links = [...d.querySelectorAll(".lp-menu a")].map((a) => a.textContent.trim());
  ok("English menu labels", links.join("|") === "Features|Pricing|Docs|Blog|Sign in|Get started", links.join("|"));
  t.click(d.querySelector(".lp-menu a.lp-menu-start"));
  await t.wait(50);
  ok("menu Start goes to /daftar", d.querySelectorAll(".login-field input").length === 3);
}

/* ------------------------ social buttons above "atau" ------------------ */
{
  console.log("\nsocial buttons");
  const t = await boot({
    login: true,
    path: "/masuk",
    lang: "id",
    route: settings({ email: true, google: true, github: true }),
  });
  const d = t.dom.window.document;
  await t.wait(200);
  const card = d.querySelector(".login-card");
  const order = [...card.querySelectorAll(".login-google, .login-divider, .login-form")].map((e) =>
    e.classList.contains("login-divider") ? "or" : e.classList.contains("login-form") ? "form" : e.classList.contains("login-github") ? "github" : "google",
  );
  ok("order is google, github, atau, form", order.join(",") === "google,github,or,form", order.join(","));
  ok("google label", /Lanjutkan dengan Google/.test(d.querySelector(".login-google")?.textContent ?? ""));
  ok("github label", /Lanjutkan dengan GitHub/.test(d.querySelector(".login-github")?.textContent ?? ""));
  ok("divider says atau", /atau/.test(d.querySelector(".login-divider")?.textContent ?? ""));
  ok("Daftar link is offered", /Daftar|Buat/.test(d.querySelector(".login-switch button")?.textContent ?? ""));
}

/* ------------------------------ signup flow ---------------------------- */
{
  console.log("\nsignup");
  const mock = createSupabaseMock();
  mock.seedUser("ada@test.dev", "rahasia123");
  const t = await boot({
    login: true,
    path: "/daftar",
    lang: "id",
    respond: streamReply(["ok"]),
    route: (href, init, body) => settings({ email: true, google: false })(href) ?? mock.route(href, init, body),
  });
  const d = t.dom.window.document;
  const [email, pass, conf] = d.querySelectorAll(".login-field input");
  const submit = () => t.click(d.querySelector(".login-submit"));
  const signups = () => t.calls.filter((c) => c.url.includes("/auth/v1/signup")).length;

  ok("title is Buat akun Nocturne", /Buat akun Nocturne/.test(d.querySelector(".login-title")?.textContent ?? ""));
  ok("no divider without social providers", !d.querySelector(".login-divider"));

  t.setInput(email, "baru@test.dev");
  t.setInput(pass, "rahasia123");
  t.setInput(conf, "berbeda123");
  submit();
  await t.wait(100);
  ok(
    "mismatched passwords show the error",
    /tidak sama/.test(d.querySelector(".login-error")?.textContent ?? ""),
    d.querySelector(".login-error")?.textContent,
  );
  ok("and send no signup request", signups() === 0);

  t.setInput(email, "ada@test.dev");
  t.setInput(conf, "rahasia123");
  submit();
  await t.wait(200);
  ok(
    "existing email shows the friendly message",
    /sudah terdaftar/.test(d.querySelector(".login-error")?.textContent ?? ""),
    d.querySelector(".login-error")?.textContent,
  );
  ok("that one did hit the server", signups() === 1);

  t.setInput(email, "baru@test.dev");
  submit();
  await t.wait(900);
  ok("a successful signup lands in the app", !!d.querySelector(".composer"));
  ok("URL is /", t.dom.window.location.pathname === "/", t.dom.window.location.pathname);
  ok("landing and login are gone", !d.querySelector(".lp") && !d.querySelector(".login"));
}

console.log(`\nlanding: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
