import { pool } from '../db/pool.js';
import { hashPassword } from '../services/auth.service.js';

const USERS = [
  ['admin@example.com',    'Jawad Haidar',     'admin',    'Admin123!'],
  ['manager@example.com',  'Mona Manager',  'manager',  'Manager123!'],
  ['designer@example.com', 'Dina Designer', 'designer', 'Designer123!'],
  ['operator@example.com', 'Omar Operator', 'operator', 'Operator123!'],
  ['reviewer@example.com', 'Rami Reviewer', 'reviewer', 'Reviewer123!'],
  ['viewer@example.com',   'Vera Viewer',   'viewer',   'Viewer123!'],
];
for (const [email, name, role, password] of USERS) {
  await pool.query(
    `INSERT INTO users (email, name, role, password_hash, active) VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (email) DO UPDATE SET name = $2, role = $3, password_hash = $4, active = true`,
    [email, name, role, hashPassword(password)],
  );
}
await pool.query("UPDATE users SET active = true WHERE email = 'mahdijawadhadi090@gmail.com'");
const { rows } = await pool.query("SELECT email, role, active FROM users WHERE email NOT LIKE 'tmp%' ORDER BY email");
console.table(rows);
await pool.end();
