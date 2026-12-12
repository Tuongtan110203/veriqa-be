import type { MailMessage } from './mailer';

/**
 * All email copy lives here, so services only pick a template and pass data.
 * Every message has a plain-text part and an HTML part (tables + inline styles: what Gmail/Outlook render reliably).
 * Anything a user typed (names, workspace names) is HTML-escaped.
 */

const BRAND = '#2563eb';
const INK = '#0f172a';
const MUTED = '#475569';
const FAINT = '#94a3b8';
const LINE = '#e2e8f0';
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

/** Shared frame: hidden preview line, logo, white card, footer with why-you-got-this + links. */
function layout(o: {
  preheader: string;
  body: string;
  reason: string;
  appUrl: string;
}) {
  const link = (path: string, label: string) =>
    `<a href="${esc(o.appUrl + path)}" style="color:${FAINT};text-decoration:underline;">${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Veriqa</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
      <tr><td style="padding:0 4px 20px 4px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="width:32px;height:32px;border-radius:8px;background:${BRAND};background-image:linear-gradient(135deg,#3b82f6,#8b5cf6);color:#ffffff;font:700 17px/32px ${FONT};text-align:center;">V</td>
          <td style="padding-left:10px;font:600 18px ${FONT};color:${INK};letter-spacing:-0.3px;">Veri<span style="color:#7c3aed;">qa</span></td>
        </tr></table>
      </td></tr>
      <tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:14px;padding:36px 36px 32px 36px;font:15px/24px ${FONT};color:${MUTED};">
        ${o.body}
      </td></tr>
      <tr><td style="padding:22px 8px 0 8px;font:12px/19px ${FONT};color:${FAINT};text-align:center;">
        ${esc(o.reason)}<br>
        ${link('/terms', 'Terms')} &nbsp;·&nbsp; ${link('/privacy', 'Privacy')} &nbsp;·&nbsp; ${link('/status', 'Status')}<br>
        © 2026 Veriqa
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

const h1 = (s: string) =>
  `<h1 style="margin:0 0 14px 0;font:600 22px/30px ${FONT};color:${INK};letter-spacing:-0.3px;">${s}</h1>`;
const p = (s: string, extra = '') =>
  `<p style="margin:0 0 16px 0;${extra}">${s}</p>`;
const note = (s: string) =>
  `<p style="margin:24px 0 0 0;padding-top:18px;border-top:1px solid ${LINE};font-size:13px;line-height:20px;color:${FAINT};">${s}</p>`;

/** Bulletproof button (a table cell, so Outlook draws it too) + the raw link for clients that block buttons. */
const button = (href: string, label: string) => `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px 0;"><tr>
  <td style="border-radius:9px;background:${BRAND};">
    <a href="${esc(href)}" style="display:inline-block;padding:12px 22px;font:600 15px ${FONT};color:#ffffff;text-decoration:none;border-radius:9px;">${label}</a>
  </td>
</tr></table>
${p(`Or paste this link into your browser:<br><a href="${esc(href)}" style="color:${BRAND};word-break:break-all;font-size:13px;">${esc(href)}</a>`, 'font-size:13px;line-height:20px;')}`;

export const MailTemplates = {
  notification: (o: {
    to: string;
    title: string;
    body: string;
    url: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `Veriqa: ${o.title}`,
    text: `${o.title}\n${o.body}\n\n${o.url}\n\nChange what you are emailed about in Settings → Notifications.`,
    html: layout({
      appUrl: o.appUrl,
      preheader: o.body || o.title,
      reason:
        'You are receiving this because you turned on email for it in Settings → Notifications.',
      body: h1(esc(o.title)) + p(esc(o.body)) + button(o.url, 'Open in Veriqa'),
    }),
  }),

  verificationCode: (o: {
    to: string;
    name: string;
    code: string;
    ttlMin: number;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `${o.code} is your Veriqa verification code`,
    text:
      `Hi ${o.name},\n\nYour Veriqa verification code is ${o.code}. It expires in ${o.ttlMin} minutes.\n\n` +
      `If you didn't try to sign up, you can ignore this email.`,
    html: layout({
      appUrl: o.appUrl,
      preheader: `Your code is ${o.code} — it expires in ${o.ttlMin} minutes.`,
      reason: `You're receiving this because ${o.to} was used to sign up for Veriqa.`,
      body:
        h1('Confirm your email') +
        p(
          `Hi ${esc(o.name)}, enter this code in Veriqa to finish creating your account:`,
        ) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px 0;"><tr>
          <td align="center" style="background:#f8fafc;border:1px solid ${LINE};border-radius:12px;padding:20px 12px;">
            <div style="font:700 34px/40px 'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;letter-spacing:10px;color:${INK};padding-left:10px;">${esc(o.code)}</div>
            <div style="margin-top:6px;font:13px ${FONT};color:${FAINT};">Expires in ${o.ttlMin} minutes</div>
          </td>
        </tr></table>` +
        p(
          'For your security, never share this code — Veriqa will never ask you for it.',
          'font-size:14px;',
        ) +
        note(
          "Didn't try to sign up? You can safely ignore this email; no account is created without this code.",
        ),
    }),
  }),

  passwordReset: (o: {
    to: string;
    name: string;
    link: string;
    ttlMin: number;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: 'Reset your Veriqa password',
    text:
      `Hi ${o.name},\n\nReset your password with this link (valid for ${o.ttlMin} minutes):\n${o.link}\n\n` +
      `If you didn't ask for this, ignore this email — your password stays the same.`,
    html: layout({
      appUrl: o.appUrl,
      preheader: `Reset your password — the link works for ${o.ttlMin} minutes.`,
      reason: `You're receiving this because a password reset was requested for ${o.to}.`,
      body:
        h1('Reset your password') +
        p(
          `Hi ${esc(o.name)}, we got a request to reset the password of your Veriqa account. Choose a new one here:`,
        ) +
        button(o.link, 'Choose a new password') +
        p(
          `The link works once and expires in <strong style="color:${INK};">${o.ttlMin} minutes</strong>.`,
          'font-size:14px;',
        ) +
        note(
          "Didn't ask for this? Ignore this email — your password stays the same and nobody can change it without this link.",
        ),
    }),
  }),

  workspaceInvitation: (o: {
    to: string;
    inviterName: string;
    workspaceName: string;
    link: string;
    ttlDays: number;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `${o.inviterName} invited you to ${o.workspaceName} on Veriqa`,
    text:
      `${o.inviterName} invited you to join the "${o.workspaceName}" workspace on Veriqa.\n\n` +
      `Accept the invitation (valid for ${o.ttlDays} days):\n${o.link}`,
    html: layout({
      appUrl: o.appUrl,
      preheader: `${o.inviterName} invited you to the ${o.workspaceName} workspace.`,
      reason: `You're receiving this because ${o.inviterName} invited ${o.to} to a Veriqa workspace.`,
      body:
        h1(`Join ${esc(o.workspaceName)} on Veriqa`) +
        p(
          `<strong style="color:${INK};">${esc(o.inviterName)}</strong> invited you to the <strong style="color:${INK};">${esc(o.workspaceName)}</strong> workspace — ` +
            'where the team manages test cases, requirements and results together.',
        ) +
        button(o.link, 'Accept invitation') +
        p(
          `The invitation expires in <strong style="color:${INK};">${o.ttlDays} days</strong>. New to Veriqa? You'll create your account in a minute.`,
          'font-size:14px;',
        ) +
        note(
          "Not expecting this? You can ignore the email — you won't be added to anything unless you accept.",
        ),
    }),
  }),
};
