'use strict';
// Electron's fs interprets .asar paths as directories. The installer needs raw bytes.
module.exports = process.versions.electron ? require('original-fs') : require('node:fs');
