// The ONE walk that finds the folders a project config is read from (CJS, builtins plus ./project-root.cjs). The conductor
// hook, the engine (admission.mjs) and scripts/configure.mjs all ask it, so they cannot disagree about where a project starts.
// The rule: inside home, the start folder and each parent up to (not including) home are read, and `.git` is NOT a marker
// there, because this skill's config may sit at any level (a named divergence from the .git rule of project-root.cjs).
// Outside home, only a `.git` marks the project: in the start folder any `.git` counts, and in a folder above it only one the
// runner owns. With no marker, the start folder alone is used.
'use strict';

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

module.exports = { projectLevels, oldRoot, physical, isInside, ownedByRunner };
