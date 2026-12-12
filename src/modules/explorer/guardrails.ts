/** Pure rules for what the explorer may do on a live website. Enforced here, never left to the AI. */

/** Words on a button or link that the explorer never presses (English and Vietnamese). */
export const BLOCKED_WORDS = [
  'delete',
  'remove',
  'destroy',
  'erase',
  'deactivate',
  'close account',
  'cancel subscription',
  'unsubscribe',
  'pay',
  'pay now',
  'purchase',
  'buy now',
  'checkout',
  'check out',
  'place order',
  'transfer',
  'withdraw',
  'send money',
  'log out',
  'logout',
  'sign out',
  'signout',
  'reset all',
  'xoá',
  'xóa',
  'gỡ bỏ',
  'huỷ tài khoản',
  'hủy tài khoản',
  'huỷ gói',
  'hủy gói',
  'thanh toán',
  'đặt hàng',
  'mua ngay',
  'chuyển tiền',
  'rút tiền',
  'đăng xuất',
];

const fold = (s: string) =>
  ` ${s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/** The blocked word found in a label or address, matched as whole words ("Payments" is not "pay"). */
export function blockedWord(text: string, extra: string[] = []) {
  const hay = fold(text);
  return (
    [...BLOCKED_WORDS, ...extra].find((w) => {
      const needle = fold(w);
      return needle.trim().length > 0 && hay.includes(needle);
    }) ?? null
  );
}

export function sameOrigin(a: string, b: string) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** Query strings and fragments can carry tokens: they are not stored, shown or sent to the AI. */
export function safeUrl(raw: string) {
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}${u.search ? '?…' : ''}`.slice(0, 500);
  } catch {
    return raw.split(/[?#]/)[0].slice(0, 500);
  }
}

/** The same inside a longer text (console messages quote addresses). */
export function redact(text: string) {
  return text
    .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1?…')
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g, '<token>');
}
