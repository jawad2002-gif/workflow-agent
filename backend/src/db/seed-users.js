import { pool } from './pool.js';
import { hashPassword } from '../services/auth.service.js';

const USERS = [
  { email: 'admin@example.com',    name: 'Jawad Haidar',     role: 'admin',    password: 'Admin123!' },
  { email: 'manager@example.com',  name: 'Mona Manager',  role: 'manager',  password: 'Manager123!' },
  { email: 'reviewer@example.com', name: 'Rami Reviewer', role: 'reviewer', password: 'Reviewer123!' },
  { email: 'viewer@example.com',   name: 'Vera Viewer',   role: 'viewer',   password: 'Viewer123!' },
];

for (const u of USERS) {
  await pool.query(
    `INSERT INTO users (email, name, role, password_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING`,
    [u.email, u.name, u.role, hashPassword(u.password)],
  );
}
console.log('Users seeded:', USERS.map((u) => u.email).join(', '));
await pool.end();