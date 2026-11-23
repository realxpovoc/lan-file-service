interface RuntimeConfig {
  readonly apiPrefix: string;
}

export function parseRuntimeConfig(value: unknown): RuntimeConfig {
  if (typeof value !== 'object' || value === null || !('apiPrefix' in value)) {
    throw new Error('Invalid server configuration.');
  }
  const apiPrefix = value.apiPrefix;
  if (typeof apiPrefix !== 'string' || !/^\/api\/[a-zA-Z0-9-]+$/.test(apiPrefix)) {
    throw new Error('Invalid server configuration.');
  }
  return { apiPrefix };
}
