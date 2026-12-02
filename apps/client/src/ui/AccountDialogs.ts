import { type AccountSummary, api, type Role } from "../profile/api.js";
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

/** Admin page: find accounts, change roles, reset passwords. Guests aren't listed. */
export function openAdmin(account: Account): void {
  const m = openModal({ title: "Admin: accounts and roles", icon: "userCog", wide: true });
  m.body.innerHTML = `
    <p class="dim">Devs and admins are labelled on the reports they send, so their reports stand apart from players'. Only admins can open this page.</p>
    <input id="ad-q" type="search" placeholder="Search by name, username or account id" />
    <p id="ad-note" class="modal-note" hidden></p>
    <div id="ad-list"></div>`;
  m.foot.innerHTML = `<button type="button" class="btn primary" id="ad-close">Close</button>`;
  m.el.querySelector("#ad-close")?.addEventListener("click", () => m.close());
  const list = m.el.querySelector<HTMLElement>("#ad-list") as HTMLElement;
  const status = m.el.querySelector<HTMLElement>("#ad-note") as HTMLElement;
  const q = m.el.querySelector<HTMLInputElement>("#ad-q") as HTMLInputElement;
  const selfId = account.me?.account.id;

  const row = (a: AccountSummary) => `<tr data-id="${esc(a.id)}">
      <td><b>${esc(a.name)}</b><br><small class="dim mono">${esc(a.id)}</small></td>
      <td>${a.username ? esc(a.username) : '<span class="dim">none</span>'}</td>
      <td>${[a.username ? "password" : "", a.google ? "Google" : "", a.kind === "discord" ? "Discord" : "", a.kind === "dev" ? "dev login" : ""].filter(Boolean).join(", ") || esc(a.kind)}</td>
      <td><select aria-label="Role for ${esc(a.name)}">${(["player", "dev", "admin"] as Role[])
        .map((r) => `<option value="${r}" ${r === a.role ? "selected" : ""}>${ROLE_TEXT[r]}</option>`)
        .join("")}</select></td>
      <td>${a.username ? `<button type="button" class="btn" data-reset>Reset password</button>` : ""}</td>
    </tr>`;

  const load = async () => {
    try {
      const { accounts } = await api.adminAccounts(q.value);
      list.innerHTML = accounts.length
        ? `<table class="accounts"><thead><tr><th>Account</th><th>Username</th><th>Sign-in</th><th>Role</th><th></th></tr></thead><tbody>${accounts.map(row).join("")}</tbody></table>`
        : `<p class="dim">No accounts match.</p>`;
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  };
  list.addEventListener("change", async (e) => {
    const sel = e.target as HTMLSelectElement;
    const id = sel.closest<HTMLElement>("tr")?.dataset.id;
    if (!id) return;
    try {
      await api.adminSetRole(id, sel.value as Role);
      note(
        status,
        `Role changed to ${ROLE_TEXT[sel.value as Role]}.${id === selfId ? " Reopen the game menu to see it." : ""}`,
        "ok",
      );
    } catch (err) {
      note(status, (err as Error).message, "bad");
      void load();
    }
  });
  list.addEventListener("click", async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-reset]");
    const id = btn?.closest<HTMLElement>("tr")?.dataset.id;
    if (!btn || !id) return;
    if (!btn.dataset.armed) {
      btn.dataset.armed = "1";
      btn.textContent = "Sure? Signs them out";
      return;
    }
    try {
      const { password } = await api.adminResetPassword(id);
      status.hidden = false;
      status.className = "modal-note ok";
      status.innerHTML = `Temporary password: <span class="mono">${esc(password)}</span>. Send it to them privately; it's shown only once. They can change it from their account.`;
      btn.remove();
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  });
  let timer = 0;
  q.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 250);
  });
  void load();
  q.focus();
}
