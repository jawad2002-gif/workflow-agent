// Wires the analytics feature into existing files. Safe to run twice; keeps a .bak of each file.
import fs from 'node:fs';

function patch(file, steps) {
  if (!fs.existsSync(file)) return console.log(`SKIP  ${file} (not found)`);
  let s = fs.readFileSync(file, 'utf8');
  const before = s;
  for (const [done, apply] of steps) {
    if (s.includes(done)) continue;
    const next = apply(s);
    if (next === s) console.log(`WARN  ${file}: could not place "${done}" - add it by hand`);
    s = next;
  }
  if (s !== before) {
    fs.copyFileSync(file, file + '.bak');
    fs.writeFileSync(file, s);
    console.log(`OK    ${file}`);
  } else console.log(`SAME  ${file}`);
}

patch('backend/src/routes/index.js', [
  ["analytics.routes.js", (s) => s.replace(/(import [^\n]*routes\/?[^\n]*\n)(?![\s\S]*import [^\n]*routes)/, `$1import analyticsRoutes from './analytics.routes.js';\n`)],
  ["'/analytics'", (s) => s.replace(/(router\.use\('\/audit'[^\n]*\n)/, `$1router.use('/analytics', analyticsRoutes);\n`)],
]);

patch('frontend/src/api.js', [
  ['analytics:', (s) => s.replace(/(\n\s*audit:[^\n]*)/, `$1\n  analytics: () => request('/analytics'),`)],
]);

patch('frontend/src/App.jsx', [
  ['Analytics.jsx', (s) => s.replace(/(import Runs from [^\n]*\n)/, `$1import Analytics from './components/Analytics.jsx';\n`)],
  ['<Analytics />', (s) => s.replace(/(\n\s*)(<Runs\b)/, `$1<Analytics />$1$2`)],
]);
