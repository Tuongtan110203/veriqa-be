export type DiffLine = {
  kind: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type TextDiff = {
  hasChanges: boolean;
  addedLines: number;
  removedLines: number;
  lines: DiffLine[];
};

/**
 * Computes a readable line-level Myers/LCS diff between two requirement documents.
 * Caps DP matrix size cleanly for huge documents by falling back to prefix/suffix trimming.
 */
export function computeLineDiff(oldText: string, newText: string): TextDiff {
  const norm = (s: string) => s.replace(/\r\n?/g, '\n');
  const a = norm(oldText).split('\n');
  const b = norm(newText).split('\n');

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) {
    lines.push({ kind: 'same', text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  if (midA.length === 0 && midB.length === 0) {
    // identical
  } else if (midA.length * midB.length <= 250_000) {
    const m = midA.length;
    const n = midB.length;
    const dp: Uint32Array[] = Array.from(
      { length: m + 1 },
      () => new Uint32Array(n + 1),
    );
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] =
          midA[i] === midB[j]
            ? dp[i + 1][j + 1] + 1
            : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && midA[i] === midB[j]) {
        lines.push({
          kind: 'same',
          text: midA[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (j < n && (i === m || dp[i][j + 1] >= dp[i + 1][j])) {
        lines.push({
          kind: 'add',
          text: midB[j],
          newLine: prefix + j + 1,
        });
        j++;
      } else {
        lines.push({
          kind: 'remove',
          text: midA[i],
          oldLine: prefix + i + 1,
        });
        i++;
      }
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      lines.push({ kind: 'remove', text: midA[i], oldLine: prefix + i + 1 });
    }
    for (let j = 0; j < midB.length; j++) {
      lines.push({ kind: 'add', text: midB[j], newLine: prefix + j + 1 });
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oldIdx = a.length - suffix + s;
    const newIdx = b.length - suffix + s;
    lines.push({
      kind: 'same',
      text: a[oldIdx],
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  const addedLines = lines.filter((l) => l.kind === 'add').length;
  const removedLines = lines.filter((l) => l.kind === 'remove').length;
  return {
    hasChanges: addedLines > 0 || removedLines > 0,
    addedLines,
    removedLines,
    lines,
  };
}
