// The ONE walk that finds the folders a project config is read from (CJS, builtins plus ./project-root.cjs). The conductor
// hook, the engine (admission.mjs) and scripts/configure.mjs all ask it, so they cannot disagree about where a project starts for the same start folder and the same named project folder. Two copies of this file and of project-root.cjs ship: one here, one in hooks/, because each folder is copied alone.
// The rule: inside home, the start folder and each parent up to (not including) home are read, and `.git` is NOT a marker
// there, because this skill's config may sit at any level (a named divergence from the .git rule of project-root.cjs).
// Outside home, only a `.git` marks the project: in the start folder any `.git` counts, and in a folder above it only one the
// runner owns. With no marker, the start folder alone is used.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { physical, isInside, findMarkedRoot, ownedByRunner } = require('./project-root.cjs');

const MAX_LEVELS = 40;

// Is `dir` the same folder as `top` or below it? Plain path arithmetic, with no disk-top exception (a volume root may be a project).
function within(dir, top) {
  const rel = path.relative(top, dir);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// { root, outside, levels }: `levels` are the folders a project config is read from, nearest first; `root` is the folder a new config is written to.
function projectLevels({ cwd, home, projectDir }) {
  const homeAbs = physical(home);
  const cwdAbs = physical(cwd);
  if (isInside(cwdAbs, homeAbs)) {
    const levels = [];
    let dir = cwdAbs;
    for (let i = 0; i < MAX_LEVELS; i++) {
      if (dir === homeAbs) break;
      levels.push(dir);
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return { root: cwdAbs, outside: false, levels };
  }
  // The project directory named by the host (CLAUDE_PROJECT_DIR) starts the walk when the working folder is inside it.
  const named = typeof projectDir === 'string' && projectDir !== '' ? physical(projectDir) : null;
  const start = named && within(cwdAbs, named) ? named : cwdAbs;
  const root = findMarkedRoot(start, home, () => false) ?? start;
  return { root, outside: true, levels: root === homeAbs ? [] : [root] };
}

// The rule before this version, for the notice only: the nearest folder that holds a config, outside home as well as inside, stopping at home.
function oldRoot({ cwd, home, hasConfig }) {
  const homeAbs = physical(home);
  return findMarkedRoot(cwd, home, (dir) => dir !== homeAbs && hasConfig(dir), true);
}

// The NOT READ line for a project config the walk no longer reads, or null. Every caller (the conductor hook, the engine) asks here, so the
// wording and the folder names are one answer. Control characters and both Unicode line separators come out as \uXXXX escapes (the conductor's form),
// so the result is one line and running it through the conductor's notice writer again changes nothing.
const RAW_NOTICE_CHAR = new RegExp('[\\x00-\\x1f\\x7f' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const oneLine = (s) => String(s).replace(RAW_NOTICE_CHAR, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
function notReadLine({ cwd, home, projectDir, hasConfig, canonical = '.claude/coal/coalface.json' }) {
  const walk = projectLevels({ cwd, home, projectDir });
  if (!walk.outside) return null;
  const old = oldRoot({ cwd, home, hasConfig });
  if (!old || physical(old) === walk.root) return null;
  const root = walk.root;
  const working = physical(old) === physical(cwd); // the folder the session runs in: its own .git is not a runner question
  const oldGit = path.join(old, '.git');
  let line;
  if (fs.existsSync(oldGit)) {
    if (!working && !ownedByRunner(old, oldGit)) line = `NOT READ: ${old} has a .git but could not be confirmed as yours, so no config is read from it; the project folder is now ${root}. If ${old} is your project, start the session in it.`;
    else line = `NOT READ: ${old} is not the project folder, so no config is read from it; the project folder is now ${root}. If ${old} is your project, start the session in it.`;
  } else {
    const topOfDisk = path.dirname(physical(home)) === physical(home);
    const where = topOfDisk ? 'is not counted as inside your home folder, which is the top folder of the disk' : 'is outside your home folder';
    line = `NOT READ: ${old} ${where}, so a config file there no longer marks the project; the project folder is now ${root}. If ${old} is your project, run git init in it and start the session there: its config then counts again. Otherwise put the config at ${canonical} in the project folder.`;
  }
  return oneLine(line);
}

module.exports = { projectLevels, oldRoot, notReadLine, physical, isInside, ownedByRunner };
