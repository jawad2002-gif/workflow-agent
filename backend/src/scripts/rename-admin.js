import { pool } from '../db/pool.js';
const r = await pool.query("UPDATE users SET name = 'Jawad Haidar' WHERE email = 'admin@example.com' RETURNING email, name");
console.log(r.rows);
await pool.end();