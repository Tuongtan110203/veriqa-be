import {
  coveredPaths,
  samePath,
} from '../src/modules/executions/coverage-file';

const read = (value: unknown) =>
  coveredPaths(Buffer.from(JSON.stringify(value)));

describe('coverage attachment', () => {
  it('accepts a list, {files} and Istanbul output', () => {
    expect(read(['src/a.ts'])).toEqual(['src/a.ts']);
    expect(read({ files: ['./src\\b.ts'] })).toEqual(['src/b.ts']);
    expect(
      read({
        '/r/src/ran.ts': { s: { '0': 0, '1': 3 } },
        '/r/src/loaded.ts': { s: { '0': 0 } },
      }),
    ).toEqual(['/r/src/ran.ts']);
  });

  it('drops what is not an application file path', () => {
    expect(
      read([
        'a.ts',
        'a.ts',
        '',
        7,
        null,
        'node_modules/x/i.js',
        '/r/node_modules/x.js',
        'x'.repeat(501),
      ]),
    ).toEqual(['a.ts']);
    expect(read('src/a.ts')).toEqual([]);
    expect(coveredPaths(Buffer.from('not json'))).toEqual([]);
    expect(read(Array.from({ length: 2100 }, (_, i) => `f${i}`))).toHaveLength(
      2000,
    );
  });

  it('matches absolute paths by their end, but not a root file by name alone', () => {
    expect(samePath('src/a.ts', 'src/a.ts')).toBe(true);
    expect(samePath('/ci/repo/src/a.ts', 'src/a.ts')).toBe(true);
    expect(samePath('C:/repo/index.ts', 'index.ts')).toBe(true);
    expect(samePath('src/index.ts', 'index.ts')).toBe(false);
    expect(samePath('/r/mysrc/a.ts', 'src/a.ts')).toBe(false);
  });
});
