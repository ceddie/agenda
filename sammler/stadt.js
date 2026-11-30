// Stadt-Dateien (staedte/<kennung>.yml) laden
'use strict';
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const DIR = path.join(__dirname, '..', 'staedte');

const staedte = () => fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => f.replace(/\.ya?ml$/, '')).sort();
function ladeStadt(kennung) {
  if (!/^[a-z][a-z0-9-]*$/.test(kennung)) throw new Error(`Ungültige Stadt-Kennung: ${kennung}`);
  return YAML.parse(fs.readFileSync(path.join(DIR, `${kennung}.yml`), 'utf8'), { maxAliasCount: 0 });
}
module.exports = { ladeStadt, staedte, DIR };
