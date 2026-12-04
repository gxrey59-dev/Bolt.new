// The replay protocol requires integer literals and rejects duplicate keys, both of which JSON.parse erases.
export function parseGateFrame(source: string): unknown {
  if (new TextEncoder().encode(source).length > 128 * 1024) throw new Error('Frame exceeds 128 KiB');
  let i = 0;
  function skip() { while (i < source.length && /[\u0020\t\n\r]/.test(source[i])) i++; }
  function fail(reason: string): never { throw new Error(reason + ' at character ' + (i + 1)); }
  function string(): string {
    if (source[i] !== '"') fail('Expected a quoted field');
    const start = i++;
    while (i < source.length) {
      const c = source[i++];
      if (c === '"') return JSON.parse(source.slice(start, i));
      if (c === '\\') i++;
    }
    return fail('Unclosed string');
  }
  function read(depth: number): unknown {
    if (depth > 32) fail('Frame nesting exceeds 32 levels');
    skip();
    const c = source[i];
    if (c === '"') return string();
    if (c === '{' || c === '[') {
      const object = c === '{';
      const result: Record<string, unknown> = Object.create(null);
      const list: unknown[] = [];
      const end = object ? '}' : ']';
      i++;
      skip();
      if (source[i] !== end) {
        while (true) {
          if (object) {
            const key = string();
            if (Object.prototype.hasOwnProperty.call(result, key)) fail('Duplicate JSON key');
            skip();
            if (source[i++] !== ':') fail('Expected a colon');
            result[key] = read(depth + 1);
          } else list.push(read(depth + 1));
          skip();
          if (source[i] === end) break;
          if (source[i++] !== ',') fail('Expected a comma or closing bracket');
          skip();
        }
      }
      i++;
      return object ? result : list;
    }
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (source.startsWith(word, i)) { i += word.length; return value; }
    }
    const match = /^-?(?:0|[1-9]\d*)/.exec(source.slice(i));
    if (!match) fail('Expected a JSON value');
    i += match[0].length;
    if (source[i] === '.' || source[i] === 'e' || source[i] === 'E') fail('Use integer literals for cents, volume and units');
    const n = Number(match[0]);
    if (!Number.isSafeInteger(n)) fail('Integer exceeds the exact input range');
    return n;
  }
  const result = read(0);
  skip();
  if (i !== source.length) fail('Unexpected trailing content');
  return result;
}
