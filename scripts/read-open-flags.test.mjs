// 35a class 2, the kept guard: no shipped reader opens a file for reading by name with a BLOCKING open.
//
// A reader that calls fs.openSync(path, 'r') on a name a cloned repository controls, before it has judged the file's type, waits forever on a FIFO
// (a named pipe): the open blocks for a writer that never comes, and the type check that would refuse the pipe never runs. A read open that names
// O_NONBLOCK returns at once, and the descriptor's fstat then refuses a non-file. This guard reads every tracked non-test source file of the room
// (hooks/, skills/coalface/scripts/, scripts/ and scripts/lib/, .github/scripts/) and fails on any read open with no O_NONBLOCK in its flags, naming file and line.
//
// Honest limit, stated where it lives: the guard sees fs.openSync only. A blocking read through fs.readFileSync(<clone-controlled path>) would pass it. Today no
// such read exists (the class review, scratchpad/35a/rv1.return.md, section 1, read every reader by hand). The plugin/ dist is not read: it is the built twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_PATHSPECS = ['hooks', 'skills/coalface/scripts', 'scripts', '.github/scripts'];

// A read open is an openSync call that reads and names no O_NONBLOCK: one argument (the flag defaults to 'r'), a flags argument that is a string
// starting with r, a flags argument that is the literal undefined or null (both read as the default O_RDONLY), or a flags argument naming
// O_RDONLY and neither O_NONBLOCK nor O_WRONLY. The call is found in the text with comments and string
// contents blanked out, and its argument list is walked with balanced brackets, so a call split over lines, an expression path with parentheses or
// a double-quoted flag is judged like a one-line call. A hit reports the line of its openSync( token.
// Limits, stated where they live: a regex literal holding a quote can confuse the blanking; a template literal's ${} contents are blanked; a flags
// value held in a variable or given as a number is not judged; O_RDWR is not named by the rule.
const OPEN_CALL_TOKEN = /\bopenSync\s*\(/g;

// Blank out comments and the contents of string and template literals, keeping every newline and every quote, so that brackets and commas inside
// them cannot move an argument boundary. The raw text is kept beside it, because the flags are read from the raw text.
function maskCode(text) {
  const out = text.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      const e = text.indexOf('\n', i);
      const end = e < 0 ? text.length : e;
      blank(i, end);
      i = end;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? text.length : e + 2;
      blank(i, end);
      i = end;
    } else if (c === "'" || c === '"' || c === '`') {
      let k = i + 1;
      while (k < text.length && text[k] !== c) k += text[k] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(k, text.length));
      i = k + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

// Blank out comments only, keeping string contents and every newline, so the arguments are sliced from text that holds no comment (36t item 1:
// a comment inside the flags argument must not change which flags are read).
function blankComments(text) {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      const e = text.indexOf('\n', i);
      const end = e < 0 ? text.length : e;
      for (let k = i; k < end; k++) out[k] = ' ';
      i = end;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? text.length : e + 2;
      for (let k = i; k < end; k++) if (out[k] !== '\n') out[k] = ' ';
      i = end;
    } else if (c === "'" || c === '"' || c === '`') {
      let k = i + 1;
      while (k < text.length && text[k] !== c) k += text[k] === '\\' ? 2 : 1;
      i = k + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

// The top-level arguments of the call whose '(' sits at index open, read from the raw text; null when the brackets never balance.
function argsAt(masked, raw, open) {
  const args = [];
  let depth = 0;
  let start = open + 1;
  for (let k = open; k < masked.length; k++) {
    const c = masked[k];
    if (c === '(' || c === '[' || c === '{') {
      depth++;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        args.push(raw.slice(start, k).trim());
        return args[args.length - 1] === '' ? args.slice(0, -1) : args;
      }
    } else if (c === ',' && depth === 1) {
      args.push(raw.slice(start, k).trim());
      start = k + 1;
    }
  }
  return null;
}

// A blocking read open, judged on its flags argument (the second one).
function isBlockingReadOpen(args) {
  if (args === null) return true; // unbalanced: fail closed and report it
  if (args.length <= 1) return args.length === 1;
  const flags = args[1];
  if (/^['"`]r/.test(flags)) return true;
  // T-35a-rv3-1 and T-36t-cr-4: Node reads these as the default flags, O_RDONLY. Parentheses around them do not change the value.
  let bare = flags.trim();
  while (/^\(.*\)$/s.test(bare)) bare = bare.slice(1, -1).trim();
  if (/^(undefined|null|void\s*\(?\s*0\s*\)?)$/.test(bare)) return true; // 36t F-4: void 0, void (0) and void(0) are the same value
  if (/O_NONBLOCK|O_WRONLY/.test(flags)) return false;
  return /O_RDONLY/.test(flags);
}

export function openReadHits(text) {
  const code = blankComments(text);
  const masked = maskCode(code);
  const hits = [];
  const re = new RegExp(OPEN_CALL_TOKEN.source, 'g');
  let m;
  while ((m = re.exec(masked)) !== null) {
    if (!isBlockingReadOpen(argsAt(masked, code, m.index + m[0].length - 1))) continue;
    const line = text.slice(0, m.index).split('\n').length;
    hits.push({ line, text: text.split('\n')[line - 1].trim() });
  }
  return hits;
}

function sourceFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...SCAN_PATHSPECS], {
    cwd: REPO, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 16 * 1024 * 1024, env: gitTestEnv(path.dirname(REPO)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${REPO}: ${r.stderr}`);
  return r.stdout.split('\0').filter((p) => /\.m?js$/.test(p) && !/\.test\.m?js$/.test(p));
}

test('35a control: the read-open rule matches a blocking read open and nothing that names O_NONBLOCK or a write', () => {
  assert.equal(openReadHits("const fd = fs.openSync(file, 'r');").length, 1, 'a read open with the r flag must match');
  assert.equal(openReadHits('const fd = fs.openSync(file);').length, 1, 'a read open with no flag must match');
  assert.equal(openReadHits("const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));").length, 0,
    'a read open that names O_NONBLOCK is the fix, never a hit');
  assert.equal(openReadHits("const fd = fs.openSync(temp, 'wx');").length, 0, 'an exclusive write open is not a read');
  // 35a rv2 F1: four blocking spellings the old per-line matcher missed. Each is a read open with no O_NONBLOCK, so each must be a hit.
  assert.equal(openReadHits("const fd = fs.openSync(path.join(dir, 'c.json'), 'r');").length, 1, 'an expression path with the r flag is a read open');
  assert.equal(openReadHits('const fd = fs.openSync(p, "r");').length, 1, 'a double-quoted r flag is a read open');
  assert.equal(openReadHits('const fd = fs.openSync(file, fs.constants.O_RDONLY);').length, 1, 'O_RDONLY without O_NONBLOCK is a blocking read open');
  assert.equal(openReadHits("const fd = fs.openSync(\n  p,\n  'r');").length, 1, 'a call split across lines is a read open');
});

// T-35a-rv3-1 (rv3 arm 11): Node reads an undefined or null flags argument as O_RDONLY (the flags default), so it is a blocking read open.
test('35a rv3-1: a read open whose flags argument is the literal undefined or null is a blocking read open', () => {
  assert.equal(openReadHits('const fd = fs.openSync(p, undefined, 0o600);').length, 1, 'fs.openSync(p, undefined, mode) reads as O_RDONLY: a hit');
  assert.equal(openReadHits('const fd = fs.openSync(p, null);').length, 1, 'fs.openSync(p, null) reads as O_RDONLY: a hit');
  assert.equal(openReadHits("const fd = fs.openSync(p, undefined, 0o600); // fs.openSync(p, 'r')").length, 1, 'the comment does not hide the call');
});

// T-35a-rv3-1, the comment-in-flags half (36t item 1): a comment inside the argument list does not change what the flags are. The flags are read
// with comments blanked, so a comment that names O_NONBLOCK is not the fix, and a comment that names r or O_RDONLY is not the flag.
test('36t item 1 (T-35a-rv3-1): a comment inside the flags argument does not hide a blocking read open', () => {
  assert.equal(openReadHits("const fd = fs.openSync(p, /* x */ 'r');").length, 1, 'a comment before the r flag: still a read open');
  assert.equal(openReadHits('const fd = fs.openSync(p, fs.constants.O_RDONLY /* O_NONBLOCK */);').length, 1, 'O_NONBLOCK named only in a comment is not the fix');
  assert.equal(openReadHits('const fd = fs.openSync(p, null /* x */);').length, 1, 'null with a trailing comment: the default flags, a hit');
  assert.equal(openReadHits('const fd = fs.openSync(p, undefined /* default */);').length, 1, 'undefined with a trailing comment: the default flags, a hit');
  assert.equal(openReadHits("const fd = fs.openSync(p, 'wx' /* r */);").length, 0, 'a write flag whose comment says r is still a write');
  assert.equal(openReadHits('const fd = fs.openSync(p, fs.constants.O_WRONLY /* O_RDONLY */);').length, 0, 'a write-only flag whose comment names O_RDONLY is a write');
});

// T-36t-cr-4: void 0 and a parenthesised undefined or null read as the default flags (O_RDONLY), so each is a blocking read open.
test('36t item 1 (T-36t-cr-4): void 0 and a parenthesised undefined or null are the default flags, a blocking read open', () => {
  assert.equal(openReadHits('const fd = fs.openSync(p, void 0);').length, 1, 'void 0 evaluates to undefined: a hit');
  // 36t F-4: the same value with the spacing that the parenthesised form allows.
  assert.equal(openReadHits('const fd = fs.openSync(p, void (0));').length, 1, 'void (0) evaluates to undefined: a hit');
  assert.equal(openReadHits('const fd = fs.openSync(p, void(0));').length, 1, 'void(0) evaluates to undefined: a hit');
  assert.equal(openReadHits('const fd = fs.openSync(p, (undefined));').length, 1, 'a parenthesised undefined: a hit');
  assert.equal(openReadHits('const fd = fs.openSync(p, (null));').length, 1, 'a parenthesised null: a hit');
});

test('35a: no tracked source reader opens a config by name with a blocking read open (O_NONBLOCK names the fix)', () => {
  const files = sourceFiles();
  assert.ok(files.length > 0, 'git listed no source file under the scanned paths: the guard read nothing');
  const found = [];
  for (const rel of files) {
    for (const h of openReadHits(fs.readFileSync(path.join(REPO, rel), 'utf8'))) found.push(`${rel}:${h.line} ${h.text}`);
  }
  assert.deepEqual(found, [], `blocking read opens (a FIFO at the name hangs them; name O_NONBLOCK and judge the descriptor):\n  ${found.join('\n  ')}`);
});
