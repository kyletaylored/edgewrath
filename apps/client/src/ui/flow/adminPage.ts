import { type AdminAccount, type AdminQuery, api, type Invite, type Role } from "../../profile/api.js";
import type { Account } from "../../profile/roster.js";
import { roleBadge } from "../AccountDialogs.js";
import { esc, note, openModal } from "../modal.js";

/**
 * The admin page (a menu screen): an accounts table (search, filters, sortable columns, pages) with a Manage dialog
 * per account, and an Invites tab. Everything is checked again on the server; this is only the front end.
 */

const ROLE_TEXT: Record<Role, string> = { player: "Player", dev: "Dev", admin: "Admin" };

function ago(ms: number | null): string {
  if (!ms) return "never";
  const s = (Date.now() - ms) / 1000;
  if (s < 3600) return "within the hour";
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 60) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString();
}
const day = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function signInText(a: AdminAccount): string {
  if (a.kind === "guest") return "Guest";
  if (a.kind === "dev") return "Dev login";
  return (
    [a.hasPassword ? "Password" : "", a.google ? "Google" : "", a.discord ? "Discord" : ""]
      .filter(Boolean)
      .join(", ") || "None"
  );
}

const COLUMNS: { key: string; label: string; sort?: string }[] = [
  { key: "name", label: "Account", sort: "name" },
  { key: "email", label: "Email" },
  { key: "signin", label: "Sign-in" },
  { key: "role", label: "Role", sort: "role" },
  { key: "characters", label: "Chars", sort: "characters" },
  { key: "seen", label: "Last seen", sort: "seen" },
  { key: "joined", label: "Joined", sort: "joined" },
  { key: "actions", label: "" },
];

export function adminPageHtml(): string {
  return `<section class="panel">
    <header><div><h2>Admin</h2><p>Accounts, roles and invites.</p></div></header>
    <div class="segmented" role="tablist" aria-label="Admin sections">
      <button type="button" role="tab" data-tab="accounts" aria-pressed="true">Accounts</button>
      <button type="button" role="tab" data-tab="invites" aria-pressed="false">Invites</button>
    </div>
    <div id="ad-body"></div>
    <p id="ad-note" class="modal-note" hidden></p>
    <div class="actions"><button id="ad-back" data-key="back">Back</button></div>
  </section>`;
}

export function bindAdminPage(root: HTMLElement, account: Account, back: () => void): void {
  const bodyEl = root.querySelector<HTMLElement>("#ad-body") as HTMLElement;
  const status = root.querySelector<HTMLElement>("#ad-note") as HTMLElement;
  const query: AdminQuery = {
    q: "",
    role: "",
    signIn: "",
    status: "",
    sort: "joined",
    dir: "desc",
    page: 1,
    pageSize: 25,
  };
  let rows: AdminAccount[] = [];
  let total = 0;
  let tab: "accounts" | "invites" = "accounts";
  const selfId = account.me?.account.id;
  const fail = (e: unknown) => note(status, (e as Error).message, "bad");

  // ---------------------------------------------------------------- accounts
  const renderAccounts = () => {
    const from = total ? (query.page - 1) * query.pageSize + 1 : 0;
    const to = Math.min(total, query.page * query.pageSize);
    const th = (c: (typeof COLUMNS)[number]) => {
      if (!c.sort) return `<th scope="col">${c.label}</th>`;
      const on = query.sort === c.sort;
      const aria = on ? (query.dir === "asc" ? "ascending" : "descending") : "none";
      return `<th scope="col" aria-sort="${aria}"><button type="button" class="sort${on ? " on" : ""}" data-sort="${c.sort}">${c.label}${on ? (query.dir === "asc" ? " ↑" : " ↓") : ""}</button></th>`;
    };
    const tr = (a: AdminAccount) => `<tr data-id="${esc(a.id)}"${a.suspended ? ' class="suspended"' : ""}>
      <td><b data-redact>${esc(a.name)}</b>${a.id === selfId ? ' <span class="badge">You</span>' : ""}${a.suspended ? ' <span class="badge bad">Suspended</span>' : ""}<br><small class="dim mono">${esc(a.id)}</small></td>
      <td>${a.email ? `<span data-redact>${esc(a.email)}</span>` : '<span class="dim">none</span>'}</td>
      <td>${esc(signInText(a))}</td>
      <td>${roleBadge(a.role) || '<span class="dim">Player</span>'}</td>
      <td class="num">${a.characters}</td>
      <td>${ago(a.lastSeenAt)}</td>
      <td>${day(a.createdAt)}</td>
      <td><button type="button" class="btn" data-manage="${esc(a.id)}">Manage</button></td>
    </tr>`;
    bodyEl.innerHTML = `
      <div class="ad-toolbar">
        <input id="ad-q" type="search" placeholder="Search name, username, email or id" value="${esc(query.q)}" aria-label="Search accounts" />
        <select id="ad-role" aria-label="Role"><option value="">All roles</option>${(["player", "dev", "admin"] as Role[]).map((r) => `<option value="${r}" ${query.role === r ? "selected" : ""}>${ROLE_TEXT[r]}s</option>`).join("")}</select>
        <select id="ad-signin" aria-label="Sign-in">${[
          ["", "Any sign-in"],
          ["password", "Password"],
          ["google", "Google"],
          ["discord", "Discord"],
          ["dev", "Dev login"],
          ["guest", "Guests"],
        ]
          .map(([v, t]) => `<option value="${v}" ${query.signIn === v ? "selected" : ""}>${t}</option>`)
          .join("")}</select>
        <select id="ad-status" aria-label="Status">${[
          ["", "Any status"],
          ["active", "Active"],
          ["suspended", "Suspended"],
        ]
          .map(([v, t]) => `<option value="${v}" ${query.status === v ? "selected" : ""}>${t}</option>`)
          .join("")}</select>
      </div>
      <div class="table-wrap"><table class="accounts data">
        <thead><tr>${COLUMNS.map(th).join("")}</tr></thead>
        <tbody>${rows.length ? rows.map(tr).join("") : `<tr><td colspan="${COLUMNS.length}" class="dim">No accounts match.</td></tr>`}</tbody>
      </table></div>
      <div class="ad-pager">
        <span class="dim">${total ? `${from}–${to} of ${total}` : "0 accounts"}</span>
        <select id="ad-size" aria-label="Rows per page">${[10, 25, 50, 100].map((n) => `<option value="${n}" ${query.pageSize === n ? "selected" : ""}>${n} per page</option>`).join("")}</select>
        <button type="button" class="btn" id="ad-prev" ${query.page <= 1 ? "disabled" : ""}>Previous</button>
        <button type="button" class="btn" id="ad-next" ${to >= total ? "disabled" : ""}>Next</button>
      </div>`;
    const q = bodyEl.querySelector<HTMLInputElement>("#ad-q") as HTMLInputElement;
    let timer = 0;
    q.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        query.q = q.value;
        query.page = 1;
        void loadAccounts(true);
      }, 250);
    });
    const sel = (id: string, key: "role" | "signIn" | "status") =>
      bodyEl.querySelector<HTMLSelectElement>(id)?.addEventListener("change", (e) => {
        query[key] = (e.target as HTMLSelectElement).value;
        query.page = 1;
        void loadAccounts();
      });
    sel("#ad-role", "role");
    sel("#ad-signin", "signIn");
    sel("#ad-status", "status");
    bodyEl.querySelector<HTMLSelectElement>("#ad-size")?.addEventListener("change", (e) => {
      query.pageSize = Number((e.target as HTMLSelectElement).value);
      query.page = 1;
      void loadAccounts();
    });
    bodyEl.querySelector("#ad-prev")?.addEventListener("click", () => {
      query.page = Math.max(1, query.page - 1);
      void loadAccounts();
    });
    bodyEl.querySelector("#ad-next")?.addEventListener("click", () => {
      query.page += 1;
      void loadAccounts();
    });
    for (const b of bodyEl.querySelectorAll<HTMLButtonElement>("[data-sort]"))
      b.addEventListener("click", () => {
        const s = b.dataset.sort as string;
        query.dir =
          query.sort === s && query.dir === "desc" ? "asc" : query.sort === s ? "desc" : s === "name" ? "asc" : "desc";
        query.sort = s;
        void loadAccounts();
      });
    for (const b of bodyEl.querySelectorAll<HTMLButtonElement>("[data-manage]"))
      b.addEventListener("click", () => {
        const a = rows.find((r) => r.id === b.dataset.manage);
        if (a) manage(a);
      });
  };

  const loadAccounts = async (keepSearchFocus = false) => {
    try {
      const r = await api.adminAccounts(query);
      rows = r.accounts;
      total = r.total;
      if (tab !== "accounts") return;
      renderAccounts();
      if (keepSearchFocus) {
        const q = bodyEl.querySelector<HTMLInputElement>("#ad-q");
        q?.focus();
        q?.setSelectionRange(q.value.length, q.value.length);
      }
    } catch (e) {
      fail(e);
    }
  };

  /** Manage one account: role, username, password, sessions, suspend, delete. */
  const manage = (a: AdminAccount) => {
    const self = a.id === selfId;
    const m = openModal({ title: `Manage ${a.name}`, icon: "userCog" });
    const canName = a.kind !== "dev" && a.kind !== "guest";
    m.body.innerHTML = `
      <p class="dim">${esc(signInText(a))} · joined ${day(a.createdAt)} · last seen ${ago(a.lastSeenAt)} · ${a.characters} characters · ${a.gold} gold${a.email ? ` · ${esc(a.email)}` : ""}</p>
      <p class="section-title">Role</p>
      <div class="row"><select id="mg-role" aria-label="Role">${(["player", "dev", "admin"] as Role[]).map((r) => `<option value="${r}" ${r === a.role ? "selected" : ""}>${ROLE_TEXT[r]}</option>`).join("")}</select><button type="button" class="btn" id="mg-role-save">Save role</button></div>
      <p class="help" style="margin:0">Devs and admins are purple in matches and labelled on their reports. Admins can open this page.</p>
      ${
        canName
          ? `<p class="section-title">Username</p>
      <div class="row"><input id="mg-name" type="text" maxlength="20" spellcheck="false" value="${esc(a.username ? a.name : "")}" aria-label="Username" /><button type="button" class="btn" id="mg-name-save">Rename</button></div>`
          : ""
      }
      <p class="section-title">Password and sessions</p>
      <div class="row" style="flex-wrap:wrap;gap:8px">
        ${a.email && account.config.email ? `<button type="button" class="btn" id="mg-reset-link">Email a reset link</button>` : ""}
        ${a.username ? `<button type="button" class="btn" id="mg-reset-temp">Set a temporary password</button>` : ""}
        <button type="button" class="btn" id="mg-signout">Sign out everywhere</button>
      </div>
      ${
        self
          ? `<p class="help" style="margin:0">Suspending or deleting your own account isn't possible here.</p>`
          : `<p class="section-title">Access</p>
      <div class="row" style="flex-wrap:wrap;gap:8px">
        <button type="button" class="btn" id="mg-suspend">${a.suspended ? "Restore account" : "Suspend account"}</button>
        <button type="button" class="btn danger" id="mg-delete">Delete account</button>
      </div>
      <div id="mg-delete-box" hidden class="stack">
        <p>This deletes ${esc(a.name)} and their characters, gear and gold for good. Type <b>${esc(a.username ?? a.name)}</b> to confirm.</p>
        <div class="row"><input id="mg-delete-confirm" type="text" spellcheck="false" aria-label="Type the username to confirm" /><button type="button" class="btn danger" id="mg-delete-go">Delete for good</button></div>
      </div>`
      }
      <p id="mg-note" class="modal-note" hidden></p>`;
    m.foot.innerHTML = `<button type="button" class="btn primary" id="mg-close">Done</button>`;
    const out = m.el.querySelector<HTMLElement>("#mg-note") as HTMLElement;
    const $ = <T extends HTMLElement>(s: string) => m.el.querySelector<T>(s);
    const act = async (fn: () => Promise<unknown>, ok: string) => {
      try {
        await fn();
        note(out, ok, "ok");
        void loadAccounts();
      } catch (e) {
        note(out, (e as Error).message, "bad");
      }
    };
    $("#mg-close")?.addEventListener("click", () => m.close());
    $("#mg-role-save")?.addEventListener("click", () => {
      const role = ($<HTMLSelectElement>("#mg-role") as HTMLSelectElement).value as Role;
      void act(() => api.adminSetRole(a.id, role), `Role changed to ${ROLE_TEXT[role]}.`);
    });
    $("#mg-name-save")?.addEventListener("click", () => {
      const name = ($<HTMLInputElement>("#mg-name") as HTMLInputElement).value.trim();
      void act(() => api.adminRename(a.id, name), `Renamed to ${name}.`);
    });
    $("#mg-reset-link")?.addEventListener("click", async () => {
      try {
        const r = await api.adminResetLink(a.id);
        note(out, `Reset link sent to ${r.sentTo}. It works for an hour.`, "ok");
      } catch (e) {
        note(out, (e as Error).message, "bad");
      }
    });
    $("#mg-reset-temp")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      if (!btn.dataset.armed) {
        btn.dataset.armed = "1";
        btn.textContent = "Sure? Signs them out";
        return;
      }
      try {
        const { password } = await api.adminResetPassword(a.id);
        out.hidden = false;
        out.className = "modal-note ok";
        out.innerHTML = `Temporary password: <span class="mono">${esc(password)}</span>. Send it to them privately; it's shown only once.`;
        btn.remove();
      } catch (err) {
        note(out, (err as Error).message, "bad");
      }
    });
    $("#mg-signout")?.addEventListener("click", () => void act(() => api.adminSignOut(a.id), "Signed out everywhere."));
    $("#mg-suspend")?.addEventListener(
      "click",
      () =>
        void act(
          async () => {
            await api.adminSuspend(a.id, !a.suspended);
            a.suspended = !a.suspended;
            const b = $("#mg-suspend");
            if (b) b.textContent = a.suspended ? "Restore account" : "Suspend account";
          },
          a.suspended ? "Restored. They can sign in again." : "Suspended and signed out.",
        ),
    );
    $("#mg-delete")?.addEventListener("click", () => {
      const box = $("#mg-delete-box");
      if (box) box.hidden = false;
      $<HTMLInputElement>("#mg-delete-confirm")?.focus();
    });
    $("#mg-delete-go")?.addEventListener("click", async () => {
      try {
        await api.adminDelete(a.id, ($<HTMLInputElement>("#mg-delete-confirm") as HTMLInputElement).value);
        m.close();
        note(status, `Deleted ${a.name}.`, "ok");
        void loadAccounts();
      } catch (e) {
        note(out, (e as Error).message, "bad");
      }
    });
  };

  // ---------------------------------------------------------------- invites
  const renderInvites = (invites: Invite[]) => {
    const emailOn = account.config.email;
    bodyEl.innerHTML = `
      <form id="iv-form" class="ad-toolbar" novalidate>
        <input id="iv-email" type="email" placeholder="Email address to invite" aria-label="Email address" ${emailOn ? "" : "disabled"} />
        <select id="iv-role" aria-label="Role">${(["player", "dev", "admin"] as Role[]).map((r) => `<option value="${r}">${ROLE_TEXT[r]}</option>`).join("")}</select>
        <button type="submit" class="btn primary" ${emailOn ? "" : "disabled"}>Send invite</button>
      </form>
      <p class="help" style="margin:0">${emailOn ? "They get a link that works for 7 days. Signing up (or in) through it gives them the role and confirms the email. Sending again to the same address replaces the old link." : "Email isn't set up on this server yet, so invites can't be sent."}</p>
      <div class="table-wrap"><table class="accounts data">
        <thead><tr><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Invited by</th><th scope="col">Sent</th><th scope="col"></th></tr></thead>
        <tbody>${
          invites.length
            ? invites
                .map(
                  (i) => `<tr data-invite="${esc(i.id)}">
          <td data-redact>${esc(i.email)}</td>
          <td>${roleBadge(i.role) || '<span class="dim">Player</span>'}</td>
          <td>${i.status === "accepted" ? `<span class="badge ok">Accepted</span>${i.acceptedBy ? ` <small class="dim">by <span data-redact>${esc(i.acceptedBy)}</span></small>` : ""}` : i.status === "pending" ? `<span class="badge">Pending</span> <small class="dim">until ${day(i.expiresAt)}</small>` : `<span class="badge bad">${i.status === "expired" ? "Expired" : "Revoked"}</span>`}</td>
          <td>${i.invitedBy ? `<span data-redact>${esc(i.invitedBy)}</span>` : '<span class="dim">deleted</span>'}</td>
          <td>${day(i.createdAt)}</td>
          <td>${i.status === "pending" || i.status === "expired" ? `<button type="button" class="btn" data-iv="resend" ${emailOn ? "" : "disabled"}>Resend</button>${i.status === "pending" ? ` <button type="button" class="btn" data-iv="revoke">Revoke</button>` : ""}` : ""}</td>
        </tr>`,
                )
                .join("")
            : `<tr><td colspan="6" class="dim">No invites yet.</td></tr>`
        }</tbody>
      </table></div>`;
    bodyEl.querySelector<HTMLFormElement>("#iv-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = (bodyEl.querySelector<HTMLInputElement>("#iv-email") as HTMLInputElement).value.trim();
      const role = (bodyEl.querySelector<HTMLSelectElement>("#iv-role") as HTMLSelectElement).value as Role;
      try {
        renderInvites((await api.invite(email, role)).invites);
        note(status, `Invite sent to ${email}.`, "ok");
      } catch (err) {
        fail(err);
      }
    });
    for (const b of bodyEl.querySelectorAll<HTMLButtonElement>("[data-iv]"))
      b.addEventListener("click", async () => {
        const id = b.closest<HTMLElement>("tr")?.dataset.invite as string;
        const what = b.dataset.iv as "resend" | "revoke";
        try {
          renderInvites((await api.inviteAction(id, what)).invites);
          note(status, what === "resend" ? "Sent again with a new link." : "Invite revoked.", "ok");
        } catch (err) {
          fail(err);
        }
      });
  };

  const loadInvites = async () => {
    try {
      const { invites } = await api.invites();
      if (tab === "invites") renderInvites(invites);
    } catch (e) {
      fail(e);
    }
  };

  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-tab]"))
    b.addEventListener("click", () => {
      tab = b.dataset.tab as typeof tab;
      for (const x of root.querySelectorAll<HTMLButtonElement>("[data-tab]"))
        x.setAttribute("aria-pressed", String(x === b));
      status.hidden = true;
      if (tab === "accounts") {
        renderAccounts();
        void loadAccounts();
      } else void loadInvites();
    });
  root.querySelector("#ad-back")?.addEventListener("click", back);
  renderAccounts();
  void loadAccounts();
}
