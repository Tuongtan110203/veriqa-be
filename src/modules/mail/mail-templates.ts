import type { ReportSection, ReportText } from '../test-schedules/report-text';
import type { MailMessage } from './mailer';

/**
 * All email copy lives here, so services only pick a template and pass data.
 * Every message has a plain-text part and an HTML part. The HTML is tables + inline styles (what Gmail and Outlook
 * render reliably), one column, one primary action, ≥ 44 px tap targets, and a <style> block that only clients with
 * dark-mode support read. Anything a user typed (names, workspace names, notification text) is HTML-escaped.
 * Colours follow the app (indigo brand on a zinc neutral scale).
 */

const BRAND = '#4f46e5';
const BRAND_SOFT = '#eef0fe';
const INK = '#18181b';
const MUTED = '#52525b';
const FAINT = '#71717a';
const LINE = '#e4e4e7';
const CANVAS = '#f4f4f5';
const FONT =
  "'Be Vietnam Pro',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

/**
 * Shared frame: hidden preview line, logo, card with an eyebrow label, footer with why-you-got-this + links.
 * The `vq-*` classes are only used by the dark-mode media query; light mode is fully inline.
 */
function layout(o: {
  preheader: string;
  eyebrow: string;
  body: string;
  reason: string;
  appUrl: string;
  lang?: string;
}) {
  const link = (path: string, label: string) =>
    `<a href="${esc(o.appUrl + path)}" class="vq-faint" style="color:${FAINT};text-decoration:underline;">${label}</a>`;
  return `<!doctype html>
<html lang="${o.lang === 'vi' ? 'vi' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Veriqa</title>
<style>
  @media (max-width: 600px) {
    .vq-card { padding: 28px 22px 24px 22px !important; }
    .vq-digit { width: 38px !important; font-size: 24px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .vq-bg { background: #0f1012 !important; }
    .vq-card { background: #1a1b1f !important; border-color: #2a2b31 !important; }
    .vq-ink { color: #ececef !important; }
    .vq-muted { color: #a6a6b0 !important; }
    .vq-faint { color: #85858f !important; }
    .vq-box { background: #222328 !important; border-color: #36373e !important; }
    .vq-line { border-color: #2a2b31 !important; }
  }
</style>
</head>
<body class="vq-bg" style="margin:0;padding:0;background:${CANVAS};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(o.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="vq-bg" style="background:${CANVAS};">
  <tr><td align="center" style="padding:40px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
      <tr><td style="padding:0 4px 24px 4px;">
        <a href="${esc(o.appUrl)}" class="vq-ink" style="text-decoration:none;font:700 20px/24px ${FONT};color:${INK};letter-spacing:-0.4px;">Veri<span style="color:${BRAND};">qa</span></a>
      </td></tr>
      <tr><td class="vq-card" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;padding:36px 40px 32px 40px;font:15px/24px ${FONT};color:${MUTED};">
        <div style="margin:0 0 14px 0;"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${BRAND_SOFT};color:${BRAND};font:600 12px/16px ${FONT};letter-spacing:0.2px;">${esc(o.eyebrow)}</span></div>
        ${o.body}
      </td></tr>
      <tr><td class="vq-faint" style="padding:24px 12px 0 12px;font:12px/19px ${FONT};color:${FAINT};text-align:center;">
        ${esc(o.reason)}<br>
        ${link('/terms', 'Terms')} &nbsp;·&nbsp; ${link('/privacy', 'Privacy')} &nbsp;·&nbsp; ${link('/status', 'Status')} &nbsp;·&nbsp; ${link('/docs', 'Help')}<br>
        <span style="display:inline-block;margin-top:6px;">Veriqa · AI test management · © 2026</span>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

const h1 = (s: string) =>
  `<h1 class="vq-ink" style="margin:0 0 12px 0;font:600 24px/32px ${FONT};color:${INK};letter-spacing:-0.4px;">${s}</h1>`;
const p = (s: string, extra = '') =>
  `<p class="vq-muted" style="margin:0 0 16px 0;${extra}">${s}</p>`;
const strong = (s: string) =>
  `<strong class="vq-ink" style="color:${INK};font-weight:600;">${s}</strong>`;

/** A quiet security note at the bottom of the card. */
const security = (title: string, text: string) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0 0;"><tr>
  <td class="vq-box" style="background:#fafafa;border:1px solid ${LINE};border-left:3px solid ${BRAND};border-radius:10px;padding:14px 16px;">
    <div class="vq-ink" style="font:600 13px/20px ${FONT};color:${INK};">${title}</div>
    <div class="vq-faint" style="margin-top:2px;font:13px/20px ${FONT};color:${FAINT};">${text}</div>
  </td>
</tr></table>`;

/** Bulletproof 44 px button (a table cell, so Outlook draws it too) + the raw link for clients that block buttons. */
const button = (
  href: string,
  label: string,
  hint = 'Button not working? Paste this link into your browser:',
) => `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px 0;"><tr>
  <td style="border-radius:10px;background:${BRAND};">
    <a href="${esc(href)}" style="display:inline-block;padding:12px 24px;min-height:20px;font:600 15px/20px ${FONT};color:#ffffff;text-decoration:none;border-radius:10px;">${label} &rarr;</a>
  </td>
</tr></table>
<p class="vq-faint" style="margin:0;font:12px/19px ${FONT};color:${FAINT};">${hint}<br>
<a href="${esc(href)}" style="color:${BRAND};word-break:break-all;">${esc(href)}</a></p>`;

/** The code as separate digit boxes — easy to read and to type on a phone. */
const codeBoxes = (code: string, ttlMin: number) => {
  const cells = [...code]
    .map(
      (d) =>
        `<td class="vq-digit vq-box vq-ink" style="width:46px;height:56px;border:1px solid ${LINE};border-radius:10px;background:#fafafa;text-align:center;font:600 28px/56px ${MONO};color:${INK};">${esc(d)}</td>`,
    )
    .join('<td style="width:8px;"></td>');
  return `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 10px 0;"><tr>${cells}</tr></table>
<p class="vq-faint" style="margin:0 0 20px 0;font:13px/20px ${FONT};color:${FAINT};">Expires in ${ttlMin} minutes</p>`;
};

/** A grid of numbers (label + value), two per row; a value may be flagged to stand out. */
const stats = (items: { label: string; value: string; flag?: boolean }[]) => {
  const cell = (s?: { label: string; value: string; flag?: boolean }) =>
    s
      ? `<td class="vq-box" width="50%" style="padding:12px 14px;border:1px solid ${LINE};border-radius:10px;background:#fafafa;">
          <div class="vq-faint" style="font:12px/16px ${FONT};color:${FAINT};">${esc(s.label)}</div>
          <div class="vq-ink" style="margin-top:2px;font:600 20px/26px ${FONT};color:${s.flag ? '#e11d48' : INK};">${esc(s.value)}</div>
        </td>`
      : '<td width="50%"></td>';
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += 2)
    rows.push(
      `<tr>${cell(items[i])}<td style="width:8px;"></td>${cell(items[i + 1])}</tr><tr><td colspan="3" style="height:8px;"></td></tr>`,
    );
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 14px 0;">${rows.join('')}</table>`;
};

const TONE = { bad: '#e11d48', good: '#059669', plain: FAINT };

/** A list of the test report: tests or runs, each with a link and a quiet second line. */
const reportSection = (s: ReportSection) =>
  `<div class="vq-ink" style="margin:20px 0 8px 0;font:600 14px/20px ${FONT};color:${INK};"><span style="display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:999px;background:${TONE[s.tone]};"></span>${esc(s.title)}</div>` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${s.items
    .map(
      (i) =>
        `<tr><td class="vq-line" style="padding:9px 0;border-top:1px solid ${LINE};word-break:break-word;">` +
        (i.url
          ? `<a href="${esc(i.url)}" class="vq-ink" style="font:500 14px/20px ${FONT};color:${INK};text-decoration:none;">${esc(i.text)}</a>`
          : `<span class="vq-ink" style="font:500 14px/20px ${FONT};color:${INK};">${esc(i.text)}</span>`) +
        (i.detail
          ? `<div class="vq-faint" style="margin-top:2px;font:12px/18px ${FONT};color:${FAINT};">${esc(i.detail)}</div>`
          : '') +
        '</td></tr>',
    )
    .join('')}</table>` +
  (s.more
    ? `<p class="vq-faint" style="margin:4px 0 0 0;font:12px/18px ${FONT};color:${FAINT};">${esc(s.more)}</p>`
    : '');

export const MailTemplates = {
  /** A message from the public contact form, to Veriqa's mailbox; "Reply" answers the sender. */
  contactMessage: (o: {
    to: string;
    topic: string;
    name: string;
    email: string;
    company: string | null;
    message: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    replyTo: o.email,
    subject: `[Veriqa contact · ${o.topic}] ${o.name}`,
    text: `${o.topic} — from ${o.name} <${o.email}>${o.company ? ` (${o.company})` : ''}\n\n${o.message}\n\nReply to this email to answer ${o.name}.`,
    html: layout({
      appUrl: o.appUrl,
      eyebrow: `Contact form · ${o.topic}`,
      preheader: o.message.slice(0, 120),
      reason:
        'Sent from the contact form on the Veriqa website. Reply to answer the sender directly.',
      body:
        h1(`${esc(o.name)} wrote to Veriqa`) +
        p(
          `${strong(esc(o.email))}${o.company ? ` · ${esc(o.company)}` : ''} · ${esc(o.topic)}`,
        ) +
        `<div class="vq-box vq-ink" style="margin:0 0 18px 0;padding:16px 18px;border:1px solid ${LINE};border-radius:12px;background:#fafafa;font:15px/24px ${FONT};color:${INK};white-space:pre-wrap;">${esc(o.message)}</div>` +
        p('Reply to this email to answer them.', 'font-size:13px;'),
    }),
  }),

  /** Tells the sender their message arrived. */
  contactReceived: (o: {
    to: string;
    name: string;
    topic: string;
    message: string;
    vi: boolean;
    appUrl: string;
  }): MailMessage =>
    o.vi
      ? {
          to: o.to,
          subject: 'Veriqa đã nhận được tin nhắn của bạn',
          text: `Chào ${o.name},\n\nVeriqa đã nhận được tin nhắn của bạn (${o.topic}) và sẽ trả lời trong vòng một ngày làm việc.\n\n"${o.message}"\n\nĐội ngũ Veriqa`,
          html: layout({
            appUrl: o.appUrl,
            eyebrow: 'Đã nhận tin nhắn',
            preheader: 'Chúng tôi sẽ trả lời trong vòng một ngày làm việc.',
            reason:
              'Bạn nhận email này vì đã gửi tin nhắn qua form liên hệ của Veriqa.',
            body:
              h1(`Cảm ơn bạn, ${esc(o.name)}`) +
              p(
                `Veriqa đã nhận được tin nhắn của bạn về ${strong(esc(o.topic))} và sẽ trả lời trong vòng một ngày làm việc.`,
              ) +
              `<div class="vq-box vq-muted" style="margin:0 0 18px 0;padding:14px 16px;border:1px solid ${LINE};border-radius:12px;background:#fafafa;font:14px/22px ${FONT};color:${MUTED};white-space:pre-wrap;">${esc(o.message)}</div>` +
              p(
                'Muốn bổ sung thông tin? Chỉ cần trả lời email này.',
                'font-size:14px;',
              ),
          }),
        }
      : {
          to: o.to,
          subject: 'We received your message — Veriqa',
          text: `Hi ${o.name},\n\nThanks for contacting Veriqa about ${o.topic}. We reply within one business day.\n\n"${o.message}"\n\nThe Veriqa team`,
          html: layout({
            appUrl: o.appUrl,
            eyebrow: 'Message received',
            preheader: 'We reply within one business day.',
            reason:
              'You are receiving this because you sent a message through the Veriqa contact form.',
            body:
              h1(`Thanks, ${esc(o.name)}`) +
              p(
                `We received your message about ${strong(esc(o.topic))} and will reply within one business day.`,
              ) +
              `<div class="vq-box vq-muted" style="margin:0 0 18px 0;padding:14px 16px;border:1px solid ${LINE};border-radius:12px;background:#fafafa;font:14px/22px ${FONT};color:${MUTED};white-space:pre-wrap;">${esc(o.message)}</div>` +
              p(
                'Anything to add? Just reply to this email.',
                'font-size:14px;',
              ),
          }),
        },

  /** Something an admin of Veriqa should know now (a payment, a spike of errors…). */
  adminAlert: (o: {
    to: string;
    title: string;
    body: string;
    url: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `Veriqa alert: ${o.title}`,
    text: `${o.title}\n\n${o.body}\n\n${o.url}\n\nChange alerts in the admin site → Alerts & digest.`,
    html: layout({
      appUrl: o.appUrl,
      eyebrow: 'Admin alert',
      preheader: o.body.slice(0, 120),
      reason:
        'You are receiving this because you are a Veriqa platform admin. Change alerts in the admin site → Alerts & digest.',
      body:
        h1(esc(o.title)) +
        p(esc(o.body).replace(/\n/g, '<br>')) +
        button(o.url, 'Open the admin site'),
    }),
  }),

  /** What happened on Veriqa in the last 24 hours, for its admins. */
  adminDigest: (o: {
    to: string;
    date: string;
    headline: string;
    sections: {
      title: string;
      items: { label: string; value: string; flag?: boolean }[];
    }[];
    notes: string[];
    url: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `Veriqa daily digest · ${o.date}`,
    text: [
      `Veriqa daily digest · ${o.date}`,
      o.headline,
      ...o.sections.map(
        (s) =>
          `\n${s.title}\n${s.items.map((i) => `  ${i.label}: ${i.value}`).join('\n')}`,
      ),
      ...(o.notes.length
        ? ['\nTo look at:', ...o.notes.map((n) => `  • ${n}`)]
        : []),
      `\n${o.url}`,
    ].join('\n'),
    html: layout({
      appUrl: o.appUrl,
      eyebrow: `Daily digest · ${o.date}`,
      preheader: o.headline,
      reason:
        'You are receiving this because you are a Veriqa platform admin. Turn the digest off in the admin site → Alerts & digest.',
      body:
        h1('Your day on Veriqa') +
        p(esc(o.headline)) +
        o.sections
          .map(
            (s) =>
              `<div class="vq-ink" style="margin:18px 0 8px 0;font:600 13px/18px ${FONT};color:${INK};text-transform:uppercase;letter-spacing:0.6px;">${esc(s.title)}</div>` +
              stats(s.items),
          )
          .join('') +
        (o.notes.length
          ? `<div class="vq-ink" style="margin:18px 0 8px 0;font:600 13px/18px ${FONT};color:${INK};text-transform:uppercase;letter-spacing:0.6px;">To look at</div>` +
            `<ul style="margin:0 0 18px 0;padding-left:20px;">${o.notes.map((n) => `<li class="vq-muted" style="margin:0 0 6px 0;">${esc(n)}</li>`).join('')}</ul>`
          : '') +
        button(o.url, 'Open the admin site'),
    }),
  }),

  /** The test report of a project, already in the reader's language. */
  testReport: (o: {
    to: string;
    lang: string;
    text: ReportText;
    url: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: o.text.subject,
    text: [
      o.text.headline,
      o.text.period,
      '',
      ...o.text.stats.map((s) => `${s.label}: ${s.value}`),
      ...o.text.sections.flatMap((s) => [
        '',
        s.title,
        ...s.items.map(
          (i) => `  • ${i.text}${i.detail ? `\n    ${i.detail}` : ''}`,
        ),
        ...(s.more ? [`  ${s.more}`] : []),
      ]),
      '',
      o.url,
      '',
      o.text.reason,
    ].join('\n'),
    html: layout({
      appUrl: o.appUrl,
      lang: o.lang,
      eyebrow: o.text.eyebrow,
      preheader: `${o.text.headline} · ${o.text.period}`,
      reason: o.text.reason,
      body:
        h1(esc(o.text.headline)) +
        p(esc(o.text.period), 'font-size:13px;') +
        (o.text.stats.length ? stats(o.text.stats) : '') +
        o.text.sections.map(reportSection).join('') +
        button(o.url, esc(o.text.button), esc(o.text.buttonHint)),
    }),
  }),

  /** To every platform admin: a customer needs a person in the assistant chat. */
  supportRequest: (o: {
    to: string;
    who: string;
    workspace: string;
    reason: string;
    question: string;
    url: string;
    appUrl: string;
  }): MailMessage => ({
    to: o.to,
    subject: `Veriqa support: ${o.who} needs an answer`,
    text: `${o.who} (${o.workspace}) asked the assistant something it could not answer (${o.reason}).\n\n"${o.question}"\n\nJoin the conversation:\n${o.url}`,
    html: layout({
      appUrl: o.appUrl,
      eyebrow: 'Support request',
      preheader: o.question.slice(0, 120),
      reason: 'You are receiving this because you are a Veriqa platform admin.',
      body:
        h1(`${esc(o.who)} needs an answer`) +
        p(`${strong(esc(o.workspace))} · ${esc(o.reason)}`) +
        p(`“${esc(o.question)}”`) +
        button(o.url, 'Join the conversation'),
    }),
  }),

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
      eyebrow: 'Notification',
      preheader: o.body || o.title,
      reason:
        'You are receiving this because you turned on email for it in Settings → Notifications.',
      body:
        h1(esc(o.title)) +
        (o.body ? p(esc(o.body)) : '') +
        button(o.url, 'Open in Veriqa'),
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
      eyebrow: 'Email verification',
      preheader: `Your code is ${o.code} — it expires in ${o.ttlMin} minutes.`,
      reason: `You're receiving this because ${o.to} was used to sign up for Veriqa.`,
      body:
        h1('Confirm your email') +
        p(
          `Hi ${strong(esc(o.name))}, enter this code in Veriqa to finish creating your account:`,
        ) +
        codeBoxes(o.code, o.ttlMin) +
        security(
          'Never share this code',
          "Veriqa will never ask you for it. Didn't try to sign up? Ignore this email — no account is created without the code.",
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
      eyebrow: 'Account security',
      preheader: `Reset your password — the link works for ${o.ttlMin} minutes.`,
      reason: `You're receiving this because a password reset was requested for ${o.to}.`,
      body:
        h1('Reset your password') +
        p(
          `Hi ${strong(esc(o.name))}, we received a request to reset the password of your Veriqa account.`,
        ) +
        button(o.link, 'Choose a new password') +
        p(
          `The link works once and expires in ${strong(`${o.ttlMin} minutes`)}. Resetting signs you out of every other device.`,
          'margin-top:18px;font-size:14px;',
        ) +
        security(
          "Didn't ask for this?",
          'Ignore this email — your password stays the same and nobody can change it without this link.',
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
  }): MailMessage => {
    const initials =
      o.workspaceName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0].toUpperCase())
        .join('') || 'W';
    return {
      to: o.to,
      subject: `${o.inviterName} invited you to ${o.workspaceName} on Veriqa`,
      text:
        `${o.inviterName} invited you to join the "${o.workspaceName}" workspace on Veriqa.\n\n` +
        `Accept the invitation (valid for ${o.ttlDays} days):\n${o.link}`,
      html: layout({
        appUrl: o.appUrl,
        eyebrow: 'Workspace invitation',
        preheader: `${o.inviterName} invited you to the ${o.workspaceName} workspace.`,
        reason: `You're receiving this because ${o.inviterName} invited ${o.to} to a Veriqa workspace.`,
        body:
          `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px 0;"><tr>
            <td style="width:48px;height:48px;border-radius:12px;background:${BRAND_SOFT};color:${BRAND};font:700 18px/48px ${FONT};text-align:center;">${esc(initials)}</td>
            <td style="padding-left:14px;">
              <div class="vq-ink" style="font:600 16px/22px ${FONT};color:${INK};">${esc(o.workspaceName)}</div>
              <div class="vq-faint" style="font:13px/20px ${FONT};color:${FAINT};">Invited by ${esc(o.inviterName)}</div>
            </td>
          </tr></table>` +
          h1(`Join ${esc(o.workspaceName)} on Veriqa`) +
          p(
            `${strong(esc(o.inviterName))} invited you to work together on test cases, requirements and results.`,
          ) +
          button(o.link, 'Accept invitation') +
          p(
            `The invitation expires in ${strong(`${o.ttlDays} days`)}. New to Veriqa? You'll create your account in a minute.`,
            'margin-top:18px;font-size:14px;',
          ) +
          security(
            'Not expecting this?',
            "You can ignore this email — you won't be added to anything unless you accept.",
          ),
      }),
    };
  },
};
