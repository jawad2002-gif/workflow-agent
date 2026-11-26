// Wires the demo features into existing files. Safe to run twice; keeps a .bak of each file.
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

patch('frontend/src/api.js', [
  ['demo:', (s) => s.replace(/(\n\s*me:[^\n]*)/, `$1\n  demo: () => request('/auth/demo', { method: 'POST', body: '{}' }),`)],
]);

patch('frontend/src/App.jsx', [
  ['HowItWorks.jsx', (s) => s.replace(/(import Hero from [^\n]*\n)/, `$1import HowItWorks from './components/HowItWorks.jsx';\n`)],
  ['<HowItWorks />', (s) => s.replace(/(\n\s*)(<Hero\b[^\n]*\/>)/, `$1$2$1<HowItWorks />`)],
]);
