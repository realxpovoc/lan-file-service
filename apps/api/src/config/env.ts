import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';

export const projectRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const webRoot = path.join(projectRoot, 'apps/web');
export const webDist = path.join(webRoot, 'dist');
const publicDirectories = [webDist, path.join(webRoot, 'public')];
loadDotenv({ path: path.join(projectRoot, '.env'), quiet: true });

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.literal('0.0.0.0').default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_PREFIX: z.string().regex(/^\/api\/[a-zA-Z0-9-]+$/).default('/api/v1'),
  MAX_FILE_SIZE_MB: z.coerce.number().positive().max(30).default(30),
  STORAGE_QUOTA_MB: z.coerce.number().min(0).max(1024 * 1024).default(1024),
  FILE_RETENTION_DAYS: z.coerce.number().int().min(0).max(36500).default(30),
  UPLOAD_DIR: z.string().min(1).default('./storage/uploads'),
  METADATA_DIR: z.string().min(1).default('./storage/metadata'),
  TEMP_DIR: z.string().min(1).default('./storage/tmp'),
  API_KEY: z.string().min(24).refine((key) => key !== 'replace-with-a-long-random-secret', 'Set a generated API_KEY'),
  TLS_CERT_FILE: z.string().min(1).optional(),
  TLS_KEY_FILE: z.string().min(1).optional(),
  SESSION_TTL_MINUTES: z.coerce.number().positive().max(10080).default(480),
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(overrides: Record<string, unknown> = {}): {
  host: string; port: number; apiPrefix: string; maxUploadBytes: number;
  quotaBytes: number | null; retentionDays: number | null;
  uploadDir: string; metadataDir: string; tempDir: string; apiKey: string; sessionTtlMs: number; tlsCertFile?: string; tlsKeyFile?: string;
} {
  const env = environmentSchema.parse({ ...process.env, ...overrides });
  if (Boolean(env.TLS_CERT_FILE) !== Boolean(env.TLS_KEY_FILE)) throw new Error('Set both TLS_CERT_FILE and TLS_KEY_FILE');
  const directories = [env.UPLOAD_DIR, env.METADATA_DIR, env.TEMP_DIR].map((directory) => path.resolve(projectRoot, directory));
  if (new Set(directories).size !== directories.length) throw new Error('Storage directories must be distinct');
  if (directories.some((directory) => publicDirectories.some((publicDirectory) =>
    directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)))) {
    throw new Error('Storage directories must be outside the public web build');
  }
  return {
    host: env.HOST, port: env.PORT, apiPrefix: env.API_PREFIX,
    maxUploadBytes: Math.floor(env.MAX_FILE_SIZE_MB * 1024 * 1024),
    quotaBytes: env.STORAGE_QUOTA_MB === 0 ? null : Math.max(1, Math.floor(env.STORAGE_QUOTA_MB * 1024 * 1024)),
    retentionDays: env.FILE_RETENTION_DAYS === 0 ? null : env.FILE_RETENTION_DAYS,
    uploadDir: path.resolve(projectRoot, env.UPLOAD_DIR), metadataDir: path.resolve(projectRoot, env.METADATA_DIR),
    tempDir: path.resolve(projectRoot, env.TEMP_DIR), apiKey: env.API_KEY,
    ...(env.TLS_CERT_FILE ? { tlsCertFile: path.resolve(projectRoot, env.TLS_CERT_FILE) } : {}),
    ...(env.TLS_KEY_FILE ? { tlsKeyFile: path.resolve(projectRoot, env.TLS_KEY_FILE) } : {}),
    sessionTtlMs: env.SESSION_TTL_MINUTES * 60_000,
  };
}
