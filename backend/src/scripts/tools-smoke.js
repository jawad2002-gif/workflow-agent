import { pool, query } from '../db/pool.js';
import { runTool } from '../tools/runner.js';
import { listTools } from '../tools/registry.js';

const show = (label, r) =>
  console.log(
    `\n[${label}] -> ${r.status}` +
      (r.error ? `\n   error: ${r.error}` : '') +
      (r.description ? `\n   needs approval: ${r.description}` : ''),
  );

try {
  console.log('Registered tools:');
  console.table(listTools().map((t) => ({ name: t.name, requiresApproval: t.requiresApproval })));

  const { rows: [run] } = await query(
    `INSERT INTO agent_runs (prompt) VALUES ($1) RETURNING id`,
    ['Smoke test of tools'],
  );

  const delayed = await runTool(run.id, 'get_delayed_orders', { hours: 48, limit: 50 });
  show('get_delayed_orders', delayed);
  const orders = delayed.output?.orders ?? [];
  const paid = orders.find((o) => o.paymentStatus === 'paid');
  const unpaid = orders.find((o) => o.paymentStatus !== 'paid');
  console.log(`   found ${delayed.output?.total} delayed orders`);

  if (paid) {
    show('check_payment_status', await runTool(run.id, 'check_payment_status', { orderId: paid.orderId }));
    show('get_customer_profile', await runTool(run.id, 'get_customer_profile', { customerId: paid.customerId }));

    const draft = await runTool(run.id, 'draft_apology_email', { orderId: paid.orderId, discountPercent: 10 });
    show('draft_apology_email (paid order)', draft);

    if (draft.ok) {
      show('send_email (needs approval)', await runTool(run.id, 'send_email', { emailId: draft.output.emailId }));
    }
  }

  if (unpaid) {
    show('draft_apology_email (UNPAID order, must be refused)',
      await runTool(run.id, 'draft_apology_email', { orderId: unpaid.orderId }));
  }

  show('get_delayed_orders (bad input, must be rejected)',
    await runTool(run.id, 'get_delayed_orders', { hours: -5 }));

  const { rows: [std] } = await query(`SELECT id FROM customers WHERE tier = 'standard' LIMIT 1`);
  const { rows: [vip] } = await query(`SELECT id FROM customers WHERE tier = 'vip' LIMIT 1`);

  show('issue_discount (standard customer, must be refused)',
    await runTool(run.id, 'issue_discount', { customerId: std.id, percent: 10, reason: 'Delayed order' }));
  show('issue_discount (VIP, needs approval)',
    await runTool(run.id, 'issue_discount', { customerId: vip.id, percent: 10, reason: 'Delayed order' }));

  console.log('\nExecution trace:');
  const { rows: trace } = await query(
    `SELECT step_index AS "#", tool_name AS tool, status, duration_ms AS ms, left(error, 55) AS error
       FROM agent_steps WHERE run_id = $1 ORDER BY step_index`,
    [run.id],
  );
  console.table(trace);

  const { rows: [counts] } = await query(
    `SELECT (SELECT count(*)::int FROM email_outbox WHERE run_id = $1 AND status = 'sent') AS "emailsSent",
            (SELECT count(*)::int FROM discount_codes WHERE run_id = $1) AS "discountsIssued",
            (SELECT count(*)::int FROM approvals WHERE run_id = $1 AND status = 'pending') AS "pendingApprovals"`,
    [run.id],
  );
  console.log('Safety check (nothing sensitive should have run):', counts);
} finally {
  await pool.end();
}
