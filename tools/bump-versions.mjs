// Met à jour les ?v= de index.html d'après le contenu de chaque fichier :
// un fichier modifié reçoit une nouvelle empreinte, les autres gardent la leur.
// Lancer avant chaque commit : node tools/bump-versions.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = join(root, 'index.html');
const html = readFileSync(indexPath, 'utf8');
const changed = [];
const next = html.replace(/(src|href)="([\w.-]+\.(?:js|css))\?v=([\w]+)"/g, (all, attr, file, old) => {
  const hash = createHash('sha256').update(readFileSync(join(root, file))).digest('hex').slice(0, 8);
  if (hash !== old) changed.push(file);
  return `${attr}="${file}?v=${hash}"`;
});
if (next !== html) writeFileSync(indexPath, next);
console.log(changed.length ? 'Mis à jour : ' + changed.join(', ') : 'Rien à changer.');
