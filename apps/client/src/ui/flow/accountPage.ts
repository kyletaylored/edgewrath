import { api, type Me } from "../../profile/api.js";
import type { Account } from "../../profile/roster.js";
import { roleBadge } from "../AccountDialogs.js";
import { icon } from "../icons.js";
import { esc, note } from "../modal.js";
import { score } from "./common.js";

/**
 * The Account page (a menu screen): profile, stats, and how you sign in. Google and email are listed first; a
 * password is optional when Google is linked, so it stays folded away until asked for.
 */

type Open = "" | "name" | "password" | "email";

const scoreBox = (value: string | number, label: string) =>
  score(typeof value === "number" ? value.toLocaleString() : esc(value), esc(label));

function memberSince(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function methodGoogle(me: Me, googleOn: boolean): string {
  const a = me.account;
  const body = a.google
    ? `<p>Linked. You can sign in with Google.</p>`
    : googleOn
      ? `<p class="dim">Sign in with your Google account instead of a password.</p><div class="row"><button type="button" class="btn" id="ap-google">Link Google</button></div>`
      : `<p class="dim">Not available on this server yet.</p>`;
  return `<div class="method"><h4>Google ${a.google ? `<span class="badge ok">Linked</span>` : ""}</h4>${body}</div>`;
}

function methodEmail(me: Me, emailOn: boolean, open: Open): string {
  const a = me.account;
  const form = `<form id="ap-email-form" class="stack" novalidate>
      <label class="field">Email<input id="ap-email" type="email" autocomplete="email" maxlength="254" spellcheck="false" /></label>
      <div class="row"><button type="submit" class="btn primary">Send confirmation link</button><button type="button" class="btn" data-close>Cancel</button></div>
    </form>`;
  let body: string;
  if (!emailOn && !a.email)
    body = `<p class="dim">Email isn't set up on this server yet. Without one, an admin can reset your password.</p>`;
  else if (open === "email") body = form;
  else if (a.email)
    body = `<p data-redact>${esc(a.email)}</p>${a.pendingEmail ? `<p class="dim">Waiting for you to confirm <span data-redact>${esc(a.pendingEmail)}</span>. Check your inbox.</p>` : ""}
      <div class="row">${emailOn ? `<button type="button" class="btn" data-open="email">Change</button>` : ""}<button type="button" class="btn" id="ap-email-remove">Remove</button></div>`;
  else if (a.pendingEmail)
    body = `<p>Check your inbox: we sent a link to <b data-redact>${esc(a.pendingEmail)}</b>. It works for 24 hours.</p>
      <div class="row"><button type="button" class="btn" id="ap-email-resend">Send again</button><button type="button" class="btn" data-open="email">Use a different address</button></div>`;
  else
    body = `<p class="dim">${a.hasPassword ? "Add an email so you can reset your password yourself." : "Add an email so you can reset a password, if you ever add one."} Other players never see it.</p>
      <div class="row"><button type="button" class="btn" data-open="email">Add email</button></div>`;
  return `<div class="method"><h4>Email ${a.email ? `<span class="badge ok">Confirmed</span>` : ""}</h4>${body}</div>`;
}

function methodPassword(me: Me, open: Open): string {
  const a = me.account;
  if (a.hasPassword) {
    const body =
      open === "password"
        ? `<form id="ap-pw-form" class="stack" novalidate>
            <input type="text" autocomplete="username" value="${esc(a.username ?? "")}" hidden />
            <label class="field">Current password<input id="ap-cur" type="password" autocomplete="current-password" maxlength="128" /></label>
            <label class="field">New password<input id="ap-new" type="password" autocomplete="new-password" maxlength="128" /></label>
            <div class="row"><button type="submit" class="btn primary">Change password</button><button type="button" class="btn" data-close>Cancel</button></div>
          </form>`
        : `<p>Sign in with your username${a.email ? " or email" : ""} and password.</p><div class="row"><button type="button" class="btn" data-open="password">Change password</button></div>`;
    return `<div class="method"><h4>Password</h4>${body}</div>`;
  }
  // No password yet: optional when another way in exists (Google, Discord).
  const body =
    open === "password"
      ? `<form id="ap-pw-form" class="stack" novalidate>
          <input type="text" autocomplete="username" value="${esc(a.username ?? "")}" hidden />
          <label class="field">Password<input id="ap-new" type="password" autocomplete="new-password" maxlength="128" /></label>
          <p class="help" style="margin:0">At least 8 characters. You'll sign in with your username${a.email ? " or email" : ""} and this password.</p>
          <div class="row"><button type="submit" class="btn primary">Add password</button><button type="button" class="btn" data-close>Cancel</button></div>
        </form>`
      : a.username
        ? `<p class="dim">Optional. You don't need one to sign in with ${a.google ? "Google" : "Discord"}.</p>
        <div class="row"><button type="button" class="linkish" data-open="password">Also sign in with a password</button></div>`
        : `<p class="dim">Optional. Pick a username first.</p>`;
  return `<div class="method quiet"><h4>Password</h4>${body}</div>`;
}

export function accountPageHtml(account: Account, open: Open): string {
  const me = account.me as Me;
  const a = me.account;
  const chars = me.characters;
  const wins = chars.reduce((n, c) => n + c.wins, 0);
  const losses = chars.reduce((n, c) => n + c.losses, 0);
  const avatar = a.avatar
    ? `<img src="${esc(a.avatar)}" alt="" />`
    : `<span class="av" data-redact>${esc(a.name[0] ?? "?")}</span>`;
  const nameBlock =
    open === "name" || a.needsUsername
      ? `<form id="ap-name-form" class="stack" novalidate><label class="field">${a.needsUsername ? "Pick a username" : "Username"}<input id="ap-name" type="text" maxlength="20" spellcheck="false" value="${a.needsUsername ? "" : esc(a.name)}" /></label><p class="help" style="margin:0">3 to 20 letters, numbers, - or _. Unique, and kept the way you type it.</p><div class="row"><button type="submit" class="btn primary">Save</button>${a.needsUsername ? "" : `<button type="button" class="btn" data-close>Cancel</button>`}</div></form>`
      : `<h3><span data-redact>${esc(a.name)}</span> ${roleBadge(a.role)}</h3><p class="dim">Member since ${esc(memberSince(a.createdAt))}</p>`;
  return `<section class="panel">
    <header class="with-score"><div><h2>Account</h2><p>Your profile, and how you sign in.</p></div>${scoreBox(me.wallet.gold, "Gold")}</header>
    <div class="ap-profile"><div class="ap-avatar">${avatar}</div><div class="grow">${nameBlock}</div>${open === "name" || a.needsUsername ? "" : `<button type="button" class="btn" data-open="name">Change username</button>`}</div>
    <p class="help" style="margin:0">Your username is your name in the game: other players see it over your head.</p>
    <div class="ap-stats">${scoreBox(`${chars.length} / 5`, "Characters")}${scoreBox(wins, "Wins")}${scoreBox(losses, "Losses")}${me.rating ? scoreBox(Math.round(me.rating.rating), "Rating") : ""}</div>
    <h3 class="section-title">How you sign in</h3>
    ${methodGoogle(me, account.config.google)}
    ${methodEmail(me, account.config.email, open)}
    ${methodPassword(me, open)}
    <p id="ap-note" class="modal-note" hidden></p>
    <div class="actions">
      <button id="ap-back" data-key="back">Back</button>
      ${a.role === "admin" ? `<button id="ap-admin">${icon("userCog")} Admin</button>` : ""}
      <button id="ap-out">${icon("logOut")} Sign out</button>
    </div>
  </section>`;
}

/** Wire the page; `rerender(open, message)` redraws it. */
export function bindAccountPage(
  root: HTMLElement,
  account: Account,
  h: {
    rerender: (open: Open, msg?: [string, "ok" | "bad"]) => void;
    back: () => void;
    signedOut: () => void;
    admin: () => void;
  },
): void {
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const status = $<HTMLElement>("#ap-note") as HTMLElement;
  const val = (sel: string) => $<HTMLInputElement>(sel)?.value ?? "";
  const run = async (fn: () => Promise<Me>, ok: string) => {
    try {
      account.set(await fn());
      h.rerender("", [ok, "ok"]);
    } catch (err) {
      note(status, (err as Error).message, "bad");
    }
  };
  for (const b of root.querySelectorAll<HTMLElement>("[data-open]"))
    b.addEventListener("click", () => h.rerender(b.dataset.open as Open));
  for (const b of root.querySelectorAll<HTMLElement>("[data-close]")) b.addEventListener("click", () => h.rerender(""));
  $("#ap-google")?.addEventListener("click", () => {
    location.href = "/api/auth/google";
  });
  $<HTMLFormElement>("#ap-name-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void run(() => api.setUsername(val("#ap-name").trim()), "Username saved.");
  });
  $<HTMLFormElement>("#ap-email-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void run(() => api.addEmail(val("#ap-email")), "Check your inbox for the confirmation link.");
  });
  $("#ap-email-resend")?.addEventListener("click", () => {
    const pending = account.me?.account.pendingEmail;
    if (pending) void run(() => api.addEmail(pending), "Sent again. Check your inbox.");
  });
  $("#ap-email-remove")?.addEventListener("click", (e) => {
    const el = e.currentTarget as HTMLElement;
    if (!el.dataset.armed) {
      el.dataset.armed = "1";
      el.textContent = "Remove? You'd need an admin to reset your password";
      return;
    }
    void run(() => api.removeEmail(), "Email removed.");
  });
  $<HTMLFormElement>("#ap-pw-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const has = account.me?.account.hasPassword;
    void run(
      () => api.setPassword(has ? { current: val("#ap-cur"), password: val("#ap-new") } : { password: val("#ap-new") }),
      has ? "Password changed." : "Password added. You can now sign in with your username too.",
    );
  });
  $("#ap-back")?.addEventListener("click", h.back);
  $("#ap-admin")?.addEventListener("click", h.admin);
  $("#ap-out")?.addEventListener("click", async () => {
    await account.logout();
    h.signedOut();
  });
  root.querySelector<HTMLInputElement>("form input:not([hidden])")?.focus();
}
