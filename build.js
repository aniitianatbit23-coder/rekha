// Puts guard.py inside a script, so the website can hand it out. Run it after changing guard.py.
const fs = require('node:fs'); const path = require('node:path');
const text = fs.readFileSync(path.join(__dirname, 'guard.py'), 'utf8');
fs.writeFileSync(path.join(__dirname, 'guard-py.js'), `// Made by build.js from guard.py. Do not edit.\nconst RekhaGuardPython = ${JSON.stringify(text)};\n`);
