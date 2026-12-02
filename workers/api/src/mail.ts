/**
 * Transactional email through Cloudflare Email Sending (the `send_email` binding, no API key). The `from` address
 * must be on a domain onboarded to Email Sending. Without the binding or EMAIL_FROM, email features report off.
 */
export interface MailEnv {
  EMAIL?: SendEmail;
  /** e.g. "EdgeWrath <noreply@kyletaylor.dev>" */
  EMAIL_FROM?: string;
}

export const emailEnabled = (env: MailEnv) => !!(env.EMAIL && env.EMAIL_FROM);

function fromAddress(raw: string): string | EmailAddress {
  const m = raw.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || "EdgeWrath", email: m[2] as string } : raw.trim();
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** One short message with a single action link, as plain text and simple HTML. */
function compose(intro: string, action: string, link: string, outro: string) {
  const text = `${intro}\n\n${action}: ${link}\n\n${outro}\n\nEdgeWrath`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1c1a18;max-width:520px">
<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#c63a2f;color:#fff;text-decoration:none;font-weight:600">${escapeHtml(action)}</a></p>
<p style="color:#6b655c;font-size:13px">${escapeHtml(outro)}</p>
<p style="color:#6b655c;font-size:13px">EdgeWrath</p></div>`;
  return { text, html };
}

async function send(env: MailEnv, to: string, subject: string, body: { text: string; html: string }): Promise<void> {
  if (!env.EMAIL || !env.EMAIL_FROM) throw new Error("Email is not configured.");
  await env.EMAIL.send({ from: fromAddress(env.EMAIL_FROM), to, subject, ...body });
}

export function sendVerifyEmail(env: MailEnv, to: string, link: string) {
  return send(
    env,
    to,
    "Confirm your email for EdgeWrath",
    compose(
      "Confirm this address to add it to your EdgeWrath account. It's used to reset your password if you forget it.",
      "Confirm email",
      link,
      "The link works for 24 hours. If you didn't ask for this, ignore this email and nothing changes.",
    ),
  );
}

export function sendInviteEmail(env: MailEnv, to: string, link: string, inviter: string, role: string) {
  const as = role === "player" ? "" : ` as a ${role}`;
  return send(
    env,
    to,
    `${inviter} invited you to EdgeWrath`,
    compose(
      `${inviter} invited you to join EdgeWrath${as}, a browser 1v1 fighting game with dice crits.`,
      "Accept the invite",
      link,
      "The link works for 7 days. Create an account with a username and password, or continue with Google. If you weren't expecting this, ignore it.",
    ),
  );
}

export function sendResetEmail(env: MailEnv, to: string, link: string) {
  return send(
    env,
    to,
    "Reset your EdgeWrath password",
    compose(
      "Someone asked to reset the password for your EdgeWrath account.",
      "Choose a new password",
      link,
      "The link works for 1 hour and only once. If you didn't ask for this, ignore this email; your password stays the same.",
    ),
  );
}
