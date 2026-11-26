// Wires the new features into existing files. Safe to run twice; keeps a .bak of each file.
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

patch('backend/src/tools/registry.js', [
  ['reports.tools.js', (s) => s.replace(/(import \{[^}]*\} from '\.\/billing\.tools\.js';\n)/, `$1import { getUnpaidOrdersTool } from './reports.tools.js';\n`)],
  ['getUnpaidOrdersTool,', (s) => s.replace(/(\n\s*)(sendEmailTool,)/, `$1getUnpaidOrdersTool,$1$2`)],
]);

patch('backend/src/services/approvals.service.js', [
  ['e.order_id, e.customer_id, c.name', (s) => s.replace('e.order_id, c.name, c.tier', 'e.order_id, e.customer_id, c.name, c.tier')],
  ['customerId: e.customer_id', (s) => s.replace(/(\n\s*)toName: e\.name,/, `$1toName: e.name,$1customerId: e.customer_id,`)],
  ['customerId: c.id', (s) => s.replace(/(\n\s*)customerName: c\.name,/, `$1customerName: c.name,$1customerId: c.id,`)],
]);

patch('frontend/src/components/Approvals.jsx', [
  ['CustomerCard.jsx', (s) => s.replace(/(import \{ useApprovalText[^\n]*\n)/, `$1import { CustomerLink } from './CustomerCard.jsx';\n`)],
  ['customerId: p.customerId, name: p.toName', (s) => s.replace("name: p.toName,", 'customerId: p.customerId, name: p.toName,')],
  ['customerId: p.customerId, name: p.customerName', (s) => s.replace("name: p.customerName,", 'customerId: p.customerId, name: p.customerName,')],
  ['<CustomerLink', (s) => s.replace('<strong>{d.name}</strong>', '<CustomerLink id={d.customerId}>{d.name}</CustomerLink>')],
]);

patch('frontend/src/api.js', [
  ['customer:', (s) => s.replace(/(\n\s*me:[^\n]*)/, `$1\n  customer: (id) => request(\`/customers/\${id}/overview\`),`)],
]);

patch('frontend/src/App.jsx', [
  ['CustomerCard.jsx', (s) => s.replace(/(import Runs from [^\n]*\n)/, `$1import CustomerCard from './components/CustomerCard.jsx';\n`)],
  ['<CustomerCard />', (s) => s.replace(/(\n\s*)(<Runs\b)/, `$1<CustomerCard />$1$2`)],
]);
