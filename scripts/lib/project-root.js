// Test-only shim: project-root-owner.test.js requires './project-root.js' (CoalHearth's file name). The shipped name is project-root.cjs; this shim is NOT shipped (scripts/ is outside DIST_ITEMS).
module.exports = require('../../skills/coalface/scripts/project-root.cjs');
