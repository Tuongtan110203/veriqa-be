/**
 * Password policy — same rule as the FE strength meter (score ≥ 3 of 4), with length mandatory:
 * 10–128 chars AND at least 2 of: upper & lower case letters, a number, a symbol.
 * Returns the problem to show the user, or null when the password is acceptable.
 */
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== 'string' || p.length < 10)
    return 'Password must be at least 10 characters.';
  if (p.length > 128) return 'Password must be at most 128 characters.';
  const rules = [
    /[a-z]/.test(p) && /[A-Z]/.test(p),
    /\d/.test(p),
    /[^A-Za-z0-9]/.test(p),
  ];
  if (rules.filter(Boolean).length < 2) {
    return 'Password is too weak: use upper & lower case letters, a number and a symbol.';
  }
  return null;
}
