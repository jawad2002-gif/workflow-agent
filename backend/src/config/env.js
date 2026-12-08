import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1),
    LLM_PROVIDER: z.enum(['mock', 'anthropic']).default('mock'),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
    // Email: 'simulated' never sends anything; 'resend' sends for real through Resend.
    EMAIL_PROVIDER: z.enum(['simulated', 'resend']).default('simulated'),
    EMAIL_FROM: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    // AI provider reliability: time limit per call, extra tries after a temporary failure, first delay.
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600000).default(60000),
    LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    LLM_RETRY_BASE_MS: z.coerce.number().int().min(0).max(30000).default(500),
    // A run that has done nothing for this long while "running" is closed as failed.
    RUN_STALE_MINUTES: z.coerce.number().int().min(1).max(1440).default(10),
    APP_URL: z.string().default('http://localhost:5173'),
  })
  .refine((e) => e.EMAIL_PROVIDER !== 'resend' || Boolean(e.EMAIL_FROM), {
    message: 'EMAIL_FROM is required when EMAIL_PROVIDER=resend',
    path: ['EMAIL_FROM'],
  })
  .refine((e) => e.LLM_PROVIDER !== 'anthropic' || Boolean(e.ANTHROPIC_API_KEY), {
    message: 'ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic',
    path: ['ANTHROPIC_API_KEY'],
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
