import type { ReportText } from '../test-schedules/report-text';
import type { MailMessage } from './mailer';
import {
  bar,
  button,
  code,
  esc,
  facts,
  heading,
  layout,
  numbers,
  quote,
  rawLink,
  rows,
  sectionTitle,
  smallPrint,
  strong,
  text,
  verdict,
} from './mail-layout';

/**
 * All email copy lives here, so services only pick a template and pass data. Every message has a plain-text part and an
 * HTML part; the look is in mail-layout.ts. Anything a user typed is HTML-escaped (`esc`, or the part does it itself).
 */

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
      label: 'Contact form',
      preheader: o.message.slice(0, 120),
      reason:
        'Sent from the contact form on the Veriqa website. Reply to answer the sender directly.',
      body:
        heading(esc(o.name)) +
        text(
          `${strong(esc(o.email))}${o.company ? ` · ${esc(o.company)}` : ''} · ${esc(o.topic)}`,
        ) +
        quote(o.message),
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
            lang: 'vi',
            label: 'Liên hệ',
            preheader: 'Chúng tôi sẽ trả lời trong vòng một ngày làm việc.',
            reason:
              'Bạn nhận email này vì đã gửi tin nhắn qua form liên hệ của Veriqa.',
            body:
              heading(`Cảm ơn bạn, ${esc(o.name)}`) +
              text(
                `Veriqa đã nhận được tin nhắn của bạn về ${strong(esc(o.topic))} và sẽ trả lời trong vòng một ngày làm việc.`,
              ) +
              quote(o.message) +
              text(
                'Muốn bổ sung thông tin? Chỉ cần trả lời email này.',
                'margin:0;',
              ),
          }),
        }
      : {
          to: o.to,
          subject: 'We received your message — Veriqa',
          text: `Hi ${o.name},\n\nThanks for contacting Veriqa about ${o.topic}. We reply within one business day.\n\n"${o.message}"\n\nThe Veriqa team`,
          html: layout({
            appUrl: o.appUrl,
            label: 'Contact',
            preheader: 'We reply within one business day.',
            reason:
              'You are receiving this because you sent a message through the Veriqa contact form.',
            body:
              heading(`Thanks, ${esc(o.name)}`) +
              text(
                `We received your message about ${strong(esc(o.topic))} and will reply within one business day.`,
              ) +
              quote(o.message) +
              text('Anything to add? Just reply to this email.', 'margin:0;'),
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
      label: 'Admin alert',
      preheader: o.body.slice(0, 120),
      reason:
        'You are receiving this because you are a Veriqa platform admin. Change alerts in the admin site → Alerts & digest.',
      body:
        heading(esc(o.title)) +
        text(esc(o.body).replace(/\n/g, '<br>'), 'margin:0;') +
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
      label: o.date,
      preheader: o.headline,
      reason:
        'You are receiving this because you are a Veriqa platform admin. Turn the digest off in the admin site → Alerts & digest.',
      body:
        heading('Your day on Veriqa') +
        text(esc(o.headline), 'margin:0;') +
        o.sections.map((s) => sectionTitle(s.title) + facts(s.items)).join('') +
        (o.notes.length
          ? sectionTitle('To look at', o.notes.length, 'warn') +
            rows(o.notes.map((title) => ({ title })))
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
      o.text.project,
      o.text.period,
      '',
      ...o.text.numbers.map((s) => `${s.label}: ${s.value}`),
      ...o.text.sections.flatMap((s) => [
        '',
        `${s.title} (${s.count})`,
        ...s.items.flatMap((i) => [
          `  • ${i.title}${i.side ? ` · ${i.side.text}` : ''}`,
          ...[i.meta, ...(i.error ?? [])]
            .filter(Boolean)
            .map((line) => `    ${line}`),
        ]),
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
      label: o.text.label,
      preheader: `${o.text.project} · ${o.text.period}`,
      reason: o.text.reason,
      body:
        verdict(o.text.tone, o.text.headline, [o.text.project, o.text.period]) +
        bar(o.text.bar) +
        (o.text.numbers.length ? numbers(o.text.numbers) : '') +
        o.text.sections
          .map(
            (s) =>
              sectionTitle(s.title, s.count, s.tone) +
              rows([
                ...s.items,
                ...(s.more ? [{ title: s.more, url: o.url, quiet: true }] : []),
              ]),
          )
          .join('') +
        button(o.url, o.text.button),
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
      label: 'Support request',
      preheader: o.question.slice(0, 120),
      reason: 'You are receiving this because you are a Veriqa platform admin.',
      body:
        heading(`${esc(o.who)} needs an answer`) +
        text(`${strong(esc(o.workspace))} · ${esc(o.reason)}`) +
        quote(o.question) +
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
      label: 'Notification',
      preheader: o.body || o.title,
      reason:
        'You are receiving this because you turned on email for it in Settings → Notifications.',
      body:
        heading(esc(o.title)) +
        (o.body ? text(esc(o.body), 'margin:0;') : '') +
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
      label: 'Sign up',
      preheader: `Your code is ${o.code} — it expires in ${o.ttlMin} minutes.`,
      reason: `You're receiving this because ${o.to} was used to sign up for Veriqa.`,
      body:
        heading('Confirm your email') +
        text(
          `Hi ${strong(esc(o.name))}, enter this code in Veriqa to finish creating your account.`,
          'margin:0;',
        ) +
        code(o.code) +
        text(
          `The code expires in ${o.ttlMin} minutes.`,
          'margin:0;font-size:14px;text-align:center;',
        ) +
        smallPrint(
          "Never share this code: Veriqa will not ask you for it. Didn't try to sign up? Ignore this email, no account is created without the code.",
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
      label: 'Account',
      preheader: `Reset your password — the link works for ${o.ttlMin} minutes.`,
      reason: `You're receiving this because a password reset was requested for ${o.to}.`,
      body:
        heading('Reset your password') +
        text(
          `Hi ${strong(esc(o.name))}, choose a new password for your Veriqa account. The link works once, for ${strong(`${o.ttlMin} minutes`)}, and signs you out of every other device.`,
          'margin:0;',
        ) +
        button(o.link, 'Choose a new password') +
        smallPrint(
          rawLink(o.link),
          "Didn't ask for this? Ignore this email. Your password stays the same, and nobody can change it without this link.",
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
      label: 'Invitation',
      preheader: `${o.inviterName} invited you to the ${o.workspaceName} workspace.`,
      reason: `You're receiving this because ${o.inviterName} invited ${o.to} to a Veriqa workspace.`,
      body:
        heading(`Join ${esc(o.workspaceName)} on Veriqa`) +
        text(
          `${strong(esc(o.inviterName))} invited you to plan tests, run them and follow the results together. New to Veriqa? Creating your account takes a minute.`,
          'margin:0;',
        ) +
        button(o.link, 'Accept invitation') +
        smallPrint(
          rawLink(o.link),
          `The invitation expires in ${o.ttlDays} days. Not expecting it? Ignore this email, you are not added to anything unless you accept.`,
        ),
    }),
  }),
};
