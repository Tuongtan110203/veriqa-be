import { MAIL_LOGO } from './mail-logo';

/**
 * The look of every email: one frame and a few parts. Tables + inline styles (what Gmail and Outlook render
 * reliably); the <style> block only adds phones and dark mode, for the clients that read it.
 * Colours follow the app (indigo on a zinc neutral scale). Whatever a person typed must go through `esc`.
 */

export const BRAND = '#4f46e5';
export const INK = '#18181b';
export const MUTED = '#52525b';
export const FAINT = '#71717a';
export const LINE = '#e4e4e7';
const SOFT = '#f4f4f5';
export const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
export const MONO =
  "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

export type Tone = 'bad' | 'good' | 'warn' | 'plain';
const TONES: Record<Tone, { ink: string; soft: string; solid: string }> = {
  bad: { ink: '#b91c1c', soft: '#fef2f2', solid: '#e5595f' },
  good: { ink: '#047857', soft: '#ecfdf5', solid: '#3fae7a' },
  warn: { ink: '#b45309', soft: '#fffbeb', solid: '#e0963a' },
  plain: { ink: MUTED, soft: SOFT, solid: '#d4d4d8' },
};

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

const table = (body: string, style = '', width = '100%', cls = '') =>
  `<table role="presentation" ${cls ? `class="${cls}" ` : ''}${width ? `width="${width}" ` : ''}cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${style}">${body}</table>`;

/** Logo and what this email is, the card, and below it why the reader got it. */
export function layout(o: {
  preheader: string;
  /** a word or two at the top right: "Test report" */
  label: string;
  body: string;
  reason: string;
  appUrl: string;
  lang?: string;
}) {
  const vi = o.lang === 'vi';
  const link = (path: string, label: string) =>
    `<a href="${esc(o.appUrl + path)}" class="vq-faint" style="color:${FAINT};text-decoration:none;">${label}</a>`;
  const links = [
    link('/terms', vi ? 'Điều khoản' : 'Terms'),
    link('/privacy', vi ? 'Bảo mật' : 'Privacy'),
    link('/status', vi ? 'Trạng thái' : 'Status'),
    link('/docs', vi ? 'Trợ giúp' : 'Help'),
  ].join('&nbsp;&nbsp;·&nbsp;&nbsp;');
  return `<!doctype html>
<html lang="${vi ? 'vi' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Veriqa</title>
<style>
  @media (max-width: 600px) {
    .vq-page { padding: 20px 12px 28px 12px !important; }
    .vq-card { padding: 26px 20px 26px 20px !important; }
    .vq-h1 { font-size: 21px !important; line-height: 28px !important; }
    .vq-code { font-size: 30px !important; letter-spacing: 7px !important; padding-left: 7px !important; }
    .vq-num { font-size: 19px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .vq-bg { background: #101113 !important; }
    .vq-card { background: #1a1b1f !important; border-color: #2c2d33 !important; }
    .vq-ink { color: #f0f0f2 !important; }
    .vq-muted { color: #b4b4bd !important; }
    .vq-faint { color: #8e8e99 !important; }
    .vq-soft { background: #25262b !important; }
    .vq-line { border-color: #2c2d33 !important; }
    .vq-bad { background: #35191c !important; color: #fda4a8 !important; }
    .vq-good { background: #12301f !important; color: #7edcae !important; }
    .vq-warn { background: #35270f !important; color: #f3c176 !important; }
    .vq-link { color: #a5a3f7 !important; }
  }
</style>
</head>
<body class="vq-bg" style="margin:0;padding:0;background:${SOFT};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(o.preheader)}${'&#8199;&#65279;&#847;'.repeat(20)}</div>
${table(
  `<tr><td align="center" class="vq-page" style="padding:36px 16px 40px 16px;">
    ${table(
      `<tr><td style="padding:0 4px 18px 4px;">${table(
        `<tr>
          <td width="28" style="width:28px;"><a href="${esc(o.appUrl)}" style="text-decoration:none;"><img src="cid:${MAIL_LOGO.cid}" width="28" height="28" alt="" style="display:block;border:0;"></a></td>
          <td style="padding-left:9px;"><a href="${esc(o.appUrl)}" class="vq-ink" style="font:600 17px/28px ${FONT};color:${INK};text-decoration:none;letter-spacing:-0.3px;">Veriqa</a></td>
          <td align="right" class="vq-faint" style="font:13px/20px ${FONT};color:${FAINT};text-align:right;">${esc(o.label)}</td>
        </tr>`,
      )}</td></tr>
      <tr><td class="vq-card" style="background:#ffffff;border:1px solid ${LINE};border-radius:14px;padding:36px 40px 36px 40px;font:15px/24px ${FONT};color:${MUTED};">
        ${o.body}
      </td></tr>
      <tr><td class="vq-faint" style="padding:20px 4px 0 4px;font:12px/19px ${FONT};color:${FAINT};">
        ${esc(o.reason)}
        <div style="margin-top:10px;">© ${new Date().getFullYear()} Veriqa&nbsp;&nbsp;·&nbsp;&nbsp;${links}</div>
      </td></tr>`,
      'max-width:600px;',
    )}
  </td></tr>`,
  `background:${SOFT};`,
  '100%',
  'vq-bg',
)}
</body>
</html>`;
}

/** The one title of an email. `html` is already escaped. */
export const heading = (html: string) =>
  `<h1 class="vq-ink vq-h1" style="margin:0 0 12px 0;font:600 24px/32px ${FONT};color:${INK};letter-spacing:-0.4px;">${html}</h1>`;

export const text = (html: string, style = '') =>
  `<p class="vq-muted" style="margin:0 0 16px 0;font:15px/24px ${FONT};color:${MUTED};${style}">${html}</p>`;

export const strong = (html: string) =>
  `<strong class="vq-ink" style="color:${INK};font-weight:600;">${html}</strong>`;

/** One action, 44 px high. A table cell, so Outlook draws it too. */
export const button = (href: string, label: string) =>
  table(
    `<tr><td style="border-radius:9px;background:${BRAND};"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;font:600 15px/20px ${FONT};color:#ffffff;text-decoration:none;border-radius:9px;">${esc(label)}</a></td></tr>`,
    'margin:24px 0 0 0;',
    '',
  );

/** Small print below a line: what to do when this email was not expected, a link to copy. */
export const smallPrint = (...lines: string[]) =>
  `<div class="vq-line" style="margin:28px 0 0 0;padding:18px 0 0 0;border-top:1px solid ${LINE};">${lines
    .map(
      (l, i) =>
        `<p class="vq-faint" style="margin:${i ? '10px' : '0'} 0 0 0;font:13px/20px ${FONT};color:${FAINT};">${l}</p>`,
    )
    .join('')}</div>`;

/** For the few links that must work even where buttons do not: signing in and joining. */
export const rawLink = (href: string) =>
  `Button not working? Copy this link into your browser:<br><a href="${esc(href)}" class="vq-link" style="color:${BRAND};text-decoration:none;word-break:break-all;">${esc(href)}</a>`;

/** What somebody wrote, as they wrote it. */
export const quote = (message: string) =>
  `<div class="vq-soft vq-ink" style="margin:4px 0 18px 0;padding:16px 18px;border-radius:10px;background:${SOFT};font:15px/24px ${FONT};color:${INK};white-space:pre-wrap;word-break:break-word;">${esc(message)}</div>`;

/** A code to type or copy: one piece of text, so copying it brings no spaces along. */
export const code = (value: string) =>
  table(
    `<tr><td align="center" class="vq-soft vq-ink vq-code" style="padding:20px 0 20px 12px;border-radius:12px;background:${SOFT};font:600 36px/44px ${MONO};color:${INK};letter-spacing:12px;text-align:center;">${esc(value)}</td></tr>`,
    'margin:20px 0 12px 0;',
  );

const pill = (value: string, tone: Tone) =>
  `<span class="${tone === 'plain' ? 'vq-soft vq-muted' : `vq-${tone}`}" style="display:inline-block;margin-left:6px;padding:0 8px;border-radius:999px;background:${TONES[tone].soft};color:${TONES[tone].ink};font:600 12px/20px ${FONT};">${esc(value)}</span>`;

/** How it went, next to the title: a cross, a check or a dash. */
export const verdict = (tone: Tone, title: string, lines: string[]) =>
  table(
    `<tr>
      <td width="44" valign="top" style="width:44px;padding-top:2px;">${table(
        `<tr><td align="center" class="${tone === 'plain' ? 'vq-soft vq-muted' : `vq-${tone}`}" style="width:44px;height:44px;border-radius:12px;background:${TONES[tone].soft};color:${TONES[tone].ink};font:700 20px/44px ${FONT};text-align:center;">${{ bad: '&#10005;', good: '&#10003;', warn: '!', plain: '&ndash;' }[tone]}</td></tr>`,
        '',
        '44',
      )}</td>
      <td valign="top" style="padding-left:16px;">
        <h1 class="vq-ink vq-h1" style="margin:0;font:600 23px/30px ${FONT};color:${INK};letter-spacing:-0.4px;">${esc(title)}</h1>
        <div class="vq-faint" style="margin-top:4px;font:13px/20px ${FONT};color:${FAINT};">${lines.map(esc).join('<br>')}</div>
      </td>
    </tr>`,
  );

/** The share of each result as one bar. */
export const bar = (parts: { value: number; tone: Tone }[]) => {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((n, p) => n + p.value, 0);
  if (!total) return '';
  return table(
    `<tr>${shown
      .map(
        (p, i) =>
          `<td width="${((p.value / total) * 100).toFixed(1)}%" style="height:8px;line-height:8px;font-size:0;background:${TONES[p.tone].solid};border-radius:${i ? 0 : 4}px ${i === shown.length - 1 ? '4px 4px' : '0 0'} ${i ? 0 : 4}px;">&nbsp;</td>`,
      )
      .join(
        '<td width="2" style="width:2px;height:8px;line-height:8px;font-size:0;">&nbsp;</td>',
      )}</tr>`,
    'margin:26px 0 16px 0;',
  );
};

/** Numbers side by side, up to four. */
export const numbers = (
  items: { label: string; value: string; tone?: Tone }[],
) =>
  table(
    `<tr>${items
      .map(
        (s) =>
          `<td valign="top" width="${Math.floor(100 / items.length)}%">
            <div class="vq-faint" style="font:12px/18px ${FONT};color:${FAINT};">${esc(s.label)}</div>
            <div class="vq-num${s.tone ? '' : ' vq-ink'}" style="font:600 22px/30px ${FONT};color:${s.tone ? TONES[s.tone].solid : INK};letter-spacing:-0.3px;">${esc(s.value)}</div>
          </td>`,
      )
      .join('')}</tr>`,
  );

export const sectionTitle = (title: string, count?: number, tone?: Tone) =>
  `<div class="vq-ink" style="margin:26px 0 10px 0;font:600 15px/22px ${FONT};color:${INK};">${esc(title)}${count === undefined ? '' : pill(String(count), tone ?? 'plain')}</div>`;

export type Row = {
  title: string;
  url?: string;
  /** quiet second line */
  meta?: string;
  /** what went wrong, one entry per line */
  error?: string[];
  /** the last row, which only says that there is more */
  quiet?: boolean;
  /** at the right end */
  side?: { text: string; tone: Tone };
};

/** Rows between thin lines. */
export const rows = (items: Row[]) =>
  table(
    items
      .map((i) => {
        const title = i.quiet
          ? `font:13px/20px ${FONT};color:${FAINT};`
          : `font:500 14px/21px ${FONT};color:${INK};`;
        const cls = i.quiet ? 'vq-faint' : 'vq-ink';
        return `<tr><td class="vq-line" valign="top" style="padding:12px 0;border-top:1px solid ${LINE};word-break:break-word;">
          ${i.url ? `<a href="${esc(i.url)}" class="${cls}" style="${title}text-decoration:none;">${esc(i.title)}</a>` : `<span class="${cls}" style="${title}">${esc(i.title)}</span>`}
          ${i.meta ? `<div class="vq-faint" style="margin-top:2px;font:12px/18px ${FONT};color:${FAINT};">${esc(i.meta)}</div>` : ''}
          ${i.error?.length ? `<div class="vq-bad" style="margin-top:8px;padding:8px 12px;border-radius:8px;background:${TONES.bad.soft};color:${TONES.bad.ink};font:12px/19px ${MONO};word-break:break-word;">${i.error.map(esc).join('<br>')}</div>` : ''}
        </td>${
          i.side
            ? `<td class="vq-line" align="right" valign="top" style="padding:12px 0 12px 16px;border-top:1px solid ${LINE};white-space:nowrap;text-align:right;">${pill(i.side.text, i.side.tone)}</td>`
            : ''
        }</tr>`;
      })
      .join(''),
  );

/** Label at the left, value at the right, like a receipt. */
export const facts = (
  items: { label: string; value: string; flag?: boolean }[],
) =>
  table(
    items
      .map(
        (i) =>
          `<tr><td class="vq-line vq-muted" style="padding:9px 0;border-top:1px solid ${LINE};font:14px/20px ${FONT};color:${MUTED};">${esc(i.label)}</td><td class="vq-line${i.flag ? '' : ' vq-ink'}" align="right" style="padding:9px 0 9px 16px;border-top:1px solid ${LINE};font:600 14px/20px ${FONT};color:${i.flag ? TONES.bad.solid : INK};text-align:right;">${esc(i.value)}</td></tr>`,
      )
      .join(''),
  );
