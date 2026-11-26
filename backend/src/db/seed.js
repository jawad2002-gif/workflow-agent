import { pool, withTransaction } from './pool.js';
import { logger } from '../utils/logger.js';

const firstNames = ['Ahmad', 'Sara', 'Omar', 'Lina', 'Karim', 'Nour', 'Hassan', 'Maya', 'Ali', 'Rana', 'Fadi', 'Dana'];
const lastNames = ['Khalil', 'Haddad', 'Nasser', 'Saad', 'Youssef', 'Farah', 'Mansour', 'Aoun', 'Salameh', 'Daher'];
const subjects = [
  'Order not received',
  'Wrong item delivered',
  'Refund request',
  'Cannot update shipping address',
  'Payment charged twice',
  'Question about delivery time',
];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

async function seed() {
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM customers');
  if (rows[0].count > 0) {
    logger.info('Database already contains data, skipping seed');
    return;
  }

  await withTransaction(async (client) => {
    const customerIds = [];

    for (let i = 0; i < 30; i++) {
      const first = pick(firstNames);
      const last = pick(lastNames);
      const { rows: c } = await client.query(
        `INSERT INTO customers (name, email, tier)
         VALUES ($1, $2, $3) RETURNING id`,
        [`${first} ${last}`, `${first}.${last}${i}@example.com`.toLowerCase(), i % 4 === 0 ? 'vip' : 'standard'],
      );
      customerIds.push(c[0].id);
    }

    for (const customerId of customerIds) {
      const orderCount = randInt(2, 4);
      for (let j = 0; j < orderCount; j++) {
        const hoursAgo = randInt(1, 240);
        const delayed = hoursAgo > 48 && Math.random() < 0.45;
        const status = delayed
          ? pick(['pending', 'processing'])
          : hoursAgo > 48
            ? pick(['shipped', 'delivered', 'delivered'])
            : pick(['pending', 'processing', 'shipped']);
        const total = (Math.random() * 480 + 20).toFixed(2);

        const { rows: o } = await client.query(
          `INSERT INTO orders (customer_id, status, total_amount, created_at, updated_at)
           VALUES ($1, $2, $3, now() - ($4::int * interval '1 hour'), now() - ($4::int * interval '1 hour'))
           RETURNING id`,
          [customerId, status, total, hoursAgo],
        );

        const paymentStatus = delayed ? pick(['paid', 'paid', 'pending', 'failed']) : 'paid';
        await client.query(
          `INSERT INTO payments (order_id, status, amount, paid_at)
           VALUES ($1, $2, $3, CASE WHEN $2::text = 'paid' THEN now() - ($4::int * interval '1 hour') END)`,
          [o[0].id, paymentStatus, total, hoursAgo],
        );
      }
    }

    for (let i = 0; i < 15; i++) {
      await client.query(
        `INSERT INTO support_tickets (customer_id, subject, status, priority)
         VALUES ($1, $2, $3, $4)`,
        [pick(customerIds), pick(subjects), pick(['open', 'open', 'pending', 'resolved']), pick(['low', 'normal', 'high'])],
      );
    }
  });

  logger.info('Seed completed: 30 customers with orders, payments and tickets');
}

seed()
  .then(() => pool.end())
  .catch(async (err) => {
    logger.error({ err }, 'Seed failed');
    await pool.end();
    process.exit(1);
  });