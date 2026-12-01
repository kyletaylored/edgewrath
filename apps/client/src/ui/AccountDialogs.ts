import { type AccountSummary, api, type Role } from "../profile/api.js";
import type { Account } from "../profile/roster.js";
import { icon } from "./icons.js";
import { esc, note, openModal } from "./modal.js";

/**
 * Sign in / create account, the account panel (link Google, password) and the admin page (roles, password resets).
 * Usernames and passwords need no email, so anyone can have an account; Google is the other way in.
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

export function openSignIn(account: Account, opts: { create?: boolean; done: () => void }): void {
  let create = opts.create ?? false;
  const cfg = account.config;
  const guest = account.me?.account.kind === "guest";
  const m = openModal({ title: "Your account", icon: "user" });
  const render = () => {
    m.body.innerHTML = `
      <div class="segmented" role="group" aria-label="Sign in or create an account">
        <button type="button" data-mode="in" aria-pressed="${!create}">Sign in</button>
        <button type="button" data-mode="create" aria-pressed="${create}">Create account</button>
      </div>
      <p class="dim">${
        create
          ? guest
            ? "Pick a username and password. Your guest characters, gold and gear move into the new account."
            : "Pick a username and password. No email needed: you can link Google later from your account."
          : guest && (account.me?.characters.length ?? 0) > 0
            ? "Signing in to another account leaves this guest's characters behind. To keep them, create an account instead."
            : "Sign in with your username and password."
      }</p>
      <form id="si-form" class="modal-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
        <label class="field">Username<input id="si-user" type="text" autocomplete="username" maxlength="20" spellcheck="false" /></label>
        <label class="field">Password<input id="si-pass" type="password" autocomplete="${create ? "new-password" : "current-password"}" maxlength="128" /></label>
        ${create ? `<label class="field">Password again<input id="si-pass2" type="password" autocomplete="new-password" maxlength="128" /></label><p class="help" style="margin:0">3 to 20 letters, numbers, - or _ for the username. At least 8 characters for the password.</p>` : ""}
        <button type="submit" class="btn primary" id="si-go">${create ? "Create account" : "Sign in"}</button>
      </form>
      ${
        cfg.google || cfg.discord
          ? `<p class="section-title">Or</p><div class="row" style="flex-wrap:wrap;gap:8px">${cfg.google ? `<button type="button" class="btn" id="si-google">Continue with Google</button>` : ""}${cfg.discord ? `<button type="button" class="btn" id="si-discord">Continue with Discord</button>` : ""}</div>`
          : ""
      }
      ${create ? "" : `<p class="help" style="margin:0">Forgot your password? Ask an admin to reset it.</p>`}
      <p id="si-note" class="modal-note" hidden></p>`;
    for (const b of m.el.querySelectorAll<HTMLButtonElement>("[data-mode]"))
      b.addEventListener("click", () => {
        create = b.dataset.mode === "create";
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
  render();
}

export function openAccountPanel(account: Account, opts: { changed: () => void }): void {
  const me = account.me;
  if (!me) return;
  const a = me.account;
  const m = openModal({ title: "Your account", icon: "user" });
  m.body.innerHTML = `
    <div class="row"><div class="grow"><b>${esc(a.name)}</b> ${roleBadge(a.role)}<br><small class="dim">${a.username ? `Username ${esc(a.username)}` : "No username yet"}${a.email ? ` · ${esc(a.email)}` : ""}</small></div></div>
    <p class="section-title">Google</p>
    ${
      a.google
        ? `<p class="dim">Linked. You can sign in with Google.</p>`
        : account.config.google
          ? `<div class="row"><span class="grow dim">Link Google to sign in with it, and to add your email.</span><button type="button" class="btn" id="ac-google">Link Google</button></div>`
          : `<p class="dim">Google sign-in isn't set up on this server yet.</p>`
    }
    <p class="section-title">${a.hasPassword ? "Change password" : "Add a username and password"}</p>
    <form id="ac-form" style="display:flex;flex-direction:column;gap:12px" novalidate>
      ${
        a.hasPassword
          ? `<input type="text" autocomplete="username" value="${esc(a.username ?? "")}" hidden />
             <label class="field">Current password<input id="ac-cur" type="password" autocomplete="current-password" /></label>`
          : `<label class="field">Username<input id="ac-user" type="text" autocomplete="username" maxlength="20" spellcheck="false" /></label>`
      }
      <label class="field">New password<input id="ac-new" type="password" autocomplete="new-password" maxlength="128" /></label>
      <button type="submit" class="btn" id="ac-save">${a.hasPassword ? "Change password" : "Add username and password"}</button>
    </form>
    <p id="ac-note" class="modal-note" hidden></p>`;
  m.foot.innerHTML = `${a.role === "admin" ? `<button type="button" class="btn" id="ac-admin">${icon("userCog")} Admin</button>` : ""}<button type="button" class="btn" id="ac-out">${icon("logOut")} Sign out</button><button type="button" class="btn primary" id="ac-close">Close</button>`;
  const status = m.el.querySelector<HTMLElement>("#ac-note") as HTMLElement;
  const val = (id: string) => m.el.querySelector<HTMLInputElement>(id)?.value ?? "";
  m.el.querySelector("#ac-google")?.addEventListener("click", () => {
    location.href = "/api/auth/google";
  });
  m.el.querySelector<HTMLFormElement>("#ac-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const updated = await api.setPassword(
        a.hasPassword
          ? { current: val("#ac-cur"), password: val("#ac-new") }
          : { username: val("#ac-user").trim(), password: val("#ac-new") },
      );
      account.set(updated);
      if (a.hasPassword) note(status, "Password changed.", "ok");
      else {
        m.close();
        opts.changed();
      }
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  });
  m.el.querySelector("#ac-admin")?.addEventListener("click", () => openAdmin(account));
  m.el.querySelector("#ac-out")?.addEventListener("click", async () => {
    await account.logout();
    m.close();
    opts.changed();
  });
  m.el.querySelector("#ac-close")?.addEventListener("click", () => m.close());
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
