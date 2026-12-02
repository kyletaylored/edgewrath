import { api, type Role } from "../profile/api.js";
import type { Account } from "../profile/roster.js";
import { esc, note, openModal } from "./modal.js";

/**
 * Sign in / create account / forgot password, the reset-password dialog (from an emailed link) and the admin page
 * (roles, password resets). The account page itself is a menu screen (`Flow.accountPage`).
 */

const ROLE_TEXT: Record<Role, string> = { player: "Player", dev: "Dev", admin: "Admin" };

export function roleBadge(role: Role): string {
  return role === "player" ? "" : `<span class="badge ${role}">${ROLE_TEXT[role]}</span>`;
}

/** Messages for ?login=failed&reason=… after a Google or Discord redirect. */
export function loginFailure(reason: string | null): string {
  if (reason === "google-linked") return "That Google account is already linked to a different EdgeWrath account.";
  if (reason === "suspended") return "That account is suspended. Ask an admin if you think that's a mistake.";
  return "Sign-in didn't finish. Try again.";
}

type Mode = "in" | "create" | "forgot";

export function openSignIn(account: Account, opts: { create?: boolean; done: () => void }): void {
  let mode: Mode = opts.create ? "create" : "in";
  const cfg = account.config;
  const guest = account.me?.account.kind === "guest";
  const m = openModal({ title: "Your account", icon: "user" });
  const render = () => {
    if (mode === "forgot") return renderForgot();
    const create = mode === "create";
    m.body.innerHTML = `
      <div class="segmented" role="group" aria-label="Sign in or create an account">
        <button type="button" data-mode="in" aria-pressed="${!create}">Sign in</button>
        <button type="button" data-mode="create" aria-pressed="${create}">Create account</button>
      </div>
      <p class="dim">${
        create
          ? guest
            ? "Pick a username and password. Your guest characters, gold and gear move into the new account."
            : "Pick a username and password. No email needed: you can add one, or link Google, later."
          : guest && (account.me?.characters.length ?? 0) > 0
            ? "Signing in to another account leaves this guest's characters behind. To keep them, create an account instead."
            : "Sign in with your username (or confirmed email) and password."
      }</p>
      <form id="si-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
        <label class="field">${create ? "Username" : "Username or email"}<input id="si-user" type="text" autocomplete="username" maxlength="${create ? 20 : 254}" spellcheck="false" /></label>
        <label class="field">Password<input id="si-pass" type="password" autocomplete="${create ? "new-password" : "current-password"}" maxlength="128" /></label>
        ${create ? `<label class="field">Password again<input id="si-pass2" type="password" autocomplete="new-password" maxlength="128" /></label><p class="help" style="margin:0">3 to 20 letters, numbers, - or _ for the username. At least 8 characters for the password.</p>` : ""}
        <button type="submit" class="btn primary" id="si-go">${create ? "Create account" : "Sign in"}</button>
      </form>
      ${create ? "" : `<p><button type="button" class="linkish" id="si-forgot">Forgot your password?</button></p>`}
      ${
        cfg.google || cfg.discord
          ? `<p class="section-title">Or</p><div class="row" style="flex-wrap:wrap;gap:8px">${cfg.google ? `<button type="button" class="btn" id="si-google">Continue with Google</button>` : ""}${cfg.discord ? `<button type="button" class="btn" id="si-discord">Continue with Discord</button>` : ""}</div>`
          : ""
      }
      <p id="si-note" class="modal-note" hidden></p>`;
    for (const b of m.el.querySelectorAll<HTMLButtonElement>("[data-mode]"))
      b.addEventListener("click", () => {
        mode = b.dataset.mode as Mode;
        render();
      });
    m.el.querySelector("#si-forgot")?.addEventListener("click", () => {
      mode = "forgot";
      render();
    });
    m.el.querySelector("#si-google")?.addEventListener("click", () => {
      location.href = "/api/auth/google";
    });
    m.el.querySelector("#si-discord")?.addEventListener("click", () => {
      location.href = "/api/auth/discord";
    });
    const status = m.el.querySelector<HTMLElement>("#si-note") as HTMLElement;
    const val = (id: string) => m.el.querySelector<HTMLInputElement>(id)?.value ?? "";
    m.el.querySelector<HTMLFormElement>("#si-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const user = val("#si-user").trim();
      const pass = val("#si-pass");
      if (create && pass !== val("#si-pass2")) return note(status, "The passwords don't match.", "bad");
      const go = m.el.querySelector<HTMLButtonElement>("#si-go") as HTMLButtonElement;
      go.disabled = true;
      try {
        if (create) await account.register(user, pass);
        else await account.login(user, pass);
        m.close();
        opts.done();
      } catch (err) {
        note(status, (err as Error).message, "bad");
        go.disabled = false;
      }
    });
    m.el.querySelector<HTMLInputElement>("#si-user")?.focus();
  };

  const renderForgot = () => {
    m.body.innerHTML = cfg.email
      ? `<p>Enter your username or email. If the account has a confirmed email, we'll send a link to choose a new password.</p>
        <form id="fp-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
          <label class="field">Username or email<input id="fp-login" type="text" autocomplete="username" maxlength="254" spellcheck="false" /></label>
          <button type="submit" class="btn primary" id="fp-go">Send reset link</button>
        </form>
        <p class="help" style="margin:0">No email on your account? Ask an admin to reset your password.</p>
        <p><button type="button" class="linkish" id="fp-back">Back to sign in</button></p>
        <p id="fp-note" class="modal-note" hidden></p>`
      : `<p>Ask an admin to reset your password. They'll give you a temporary one to sign in with, which you can change from your account page.</p>
        <p><button type="button" class="linkish" id="fp-back">Back to sign in</button></p>`;
    m.el.querySelector("#fp-back")?.addEventListener("click", () => {
      mode = "in";
      render();
    });
    const status = m.el.querySelector<HTMLElement>("#fp-note");
    m.el.querySelector<HTMLFormElement>("#fp-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!status) return;
      const login = m.el.querySelector<HTMLInputElement>("#fp-login")?.value.trim() ?? "";
      if (!login) return note(status, "Enter your username or email.", "bad");
      const go = m.el.querySelector<HTMLButtonElement>("#fp-go") as HTMLButtonElement;
      go.disabled = true;
      try {
        await api.forgot(login);
        note(status, "If that account has a confirmed email, a reset link is on its way. It works for an hour.", "ok");
      } catch (err) {
        note(status, (err as Error).message, "bad");
        go.disabled = false;
      }
    });
    m.el.querySelector<HTMLInputElement>("#fp-login")?.focus();
  };
  render();
}

/** Google and Discord accounts start without a username: ask for one (it's their name in the game). */
export function openPickUsername(account: Account, done: () => void): void {
  const m = openModal({ title: "Pick a username", icon: "user" });
  m.body.innerHTML = `
    <p>Your username is your name in EdgeWrath: other players see it over your head. You can change it later.</p>
    <form id="pu-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
      <label class="field">Username<input id="pu-name" type="text" maxlength="20" spellcheck="false" autocomplete="username" /></label>
      <p class="help" style="margin:0">3 to 20 letters, numbers, - or _. Unique, and kept the way you type it.</p>
      <button type="submit" class="btn primary">Save</button>
    </form>
    <p id="pu-note" class="modal-note" hidden></p>`;
  const status = m.el.querySelector<HTMLElement>("#pu-note") as HTMLElement;
  m.el.querySelector<HTMLFormElement>("#pu-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      account.set(await api.setUsername(m.el.querySelector<HTMLInputElement>("#pu-name")?.value.trim() ?? ""));
      m.close();
      done();
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  });
  m.el.querySelector<HTMLInputElement>("#pu-name")?.focus();
}

/** From the emailed link (`/#reset=<token>`): choose a new password, which also signs you in. */
export function openResetPassword(account: Account, token: string, done: (ok: boolean) => void): void {
  const m = openModal({ title: "Choose a new password", icon: "lock" });
  m.body.innerHTML = `
    <form id="rp-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
      <label class="field">New password<input id="np-1" type="password" autocomplete="new-password" maxlength="128" /></label>
      <label class="field">New password again<input id="np-2" type="password" autocomplete="new-password" maxlength="128" /></label>
      <p class="help" style="margin:0">At least 8 characters. This signs you out everywhere else.</p>
      <button type="submit" class="btn primary" id="np-go">Set password and sign in</button>
    </form>
    <p id="np-note" class="modal-note" hidden></p>`;
  const status = m.el.querySelector<HTMLElement>("#np-note") as HTMLElement;
  const val = (id: string) => m.el.querySelector<HTMLInputElement>(id)?.value ?? "";
  m.el.querySelector<HTMLFormElement>("#rp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (val("#np-1") !== val("#np-2")) return note(status, "The passwords don't match.", "bad");
    try {
      account.set(await api.resetPassword(token, val("#np-1")));
      m.close();
      done(true);
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  });
  m.el.querySelector<HTMLInputElement>("#np-1")?.focus();
}

/**
 * From an invite link (`/#invite=<token>`): create an account (username and password, or Google), sign in to an
 * existing one, or accept on the account already signed in. The invite's role and email go onto that account.
 */
export function openInvite(
  account: Account,
  token: string,
  info: { email: string; role: Role; invitedBy: string | null },
  done: (message: string) => void,
): void {
  const as = info.role === "player" ? "" : ` as ${info.role === "admin" ? "an admin" : "a dev"}`;
  const welcome = `Welcome to EdgeWrath${as}.`;
  const signedIn = account.me && account.me.account.kind !== "guest";
  let mode: "create" | "in" | "accept" = signedIn ? "accept" : "create";
  const m = openModal({ title: "You're invited", icon: "user" });
  const render = () => {
    const intro = `<p>${info.invitedBy ? `${esc(info.invitedBy)} invited` : "You've been invited:"} <b>${esc(info.email)}</b> to join${as}. ${
      mode === "accept" ? "" : "Signing up here confirms that email on your account."
    }</p>`;
    if (mode === "accept") {
      m.body.innerHTML = `${intro}
        <p>You're signed in as <b>${esc(account.me?.account.name ?? "")}</b>. Accept the invite on this account?</p>
        <div class="row" style="flex-wrap:wrap;gap:8px"><button type="button" class="btn primary" id="iv-accept">Accept on this account</button><button type="button" class="btn" id="iv-other">Use a different account</button></div>
        <p id="iv-note" class="modal-note" hidden></p>`;
      const status = m.el.querySelector<HTMLElement>("#iv-note") as HTMLElement;
      m.el.querySelector("#iv-accept")?.addEventListener("click", async () => {
        try {
          account.set(await api.acceptInvite(token));
          m.close();
          done(welcome);
        } catch (e) {
          note(status, (e as Error).message, "bad");
        }
      });
      m.el.querySelector("#iv-other")?.addEventListener("click", async () => {
        await account.logout();
        mode = "create";
        render();
      });
      return;
    }
    const create = mode === "create";
    m.body.innerHTML = `${intro}
      <div class="segmented" role="group" aria-label="Create an account or sign in">
        <button type="button" data-mode="create" aria-pressed="${create}">Create account</button>
        <button type="button" data-mode="in" aria-pressed="${!create}">I have an account</button>
      </div>
      <form id="iv-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
        <label class="field">${create ? "Username" : "Username or email"}<input id="iv-user" type="text" autocomplete="username" maxlength="${create ? 20 : 254}" spellcheck="false" /></label>
        <label class="field">Password<input id="iv-pass" type="password" autocomplete="${create ? "new-password" : "current-password"}" maxlength="128" /></label>
        ${create ? `<p class="help" style="margin:0">Your username is your name in the game. 3 to 20 letters, numbers, - or _; at least 8 characters for the password.</p>` : ""}
        <button type="submit" class="btn primary" id="iv-go">${create ? "Create account and accept" : "Sign in and accept"}</button>
      </form>
      ${account.config.google ? `<p class="section-title">Or</p><button type="button" class="btn" id="iv-google">Continue with Google</button>` : ""}
      <p id="iv-note" class="modal-note" hidden></p>`;
    for (const b of m.el.querySelectorAll<HTMLButtonElement>("[data-mode]"))
      b.addEventListener("click", () => {
        mode = b.dataset.mode as typeof mode;
        render();
      });
    m.el.querySelector("#iv-google")?.addEventListener("click", () => {
      location.href = `/api/auth/google?invite=${encodeURIComponent(token)}`;
    });
    const status = m.el.querySelector<HTMLElement>("#iv-note") as HTMLElement;
    m.el.querySelector<HTMLFormElement>("#iv-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const user = m.el.querySelector<HTMLInputElement>("#iv-user")?.value.trim() ?? "";
      const pass = m.el.querySelector<HTMLInputElement>("#iv-pass")?.value ?? "";
      try {
        if (create) await account.register(user, pass, token);
        else await account.login(user, pass, token);
        m.close();
        done(welcome);
      } catch (err) {
        note(status, (err as Error).message, "bad");
      }
    });
    m.el.querySelector<HTMLInputElement>("#iv-user")?.focus();
  };
  render();
}
