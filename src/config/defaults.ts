export const DEFAULT_TTL_SECONDS = 30
export const DEFAULT_MAX_ENTRIES = 500
export const DEFAULT_LARGE_RESPONSE_BYTES = 2_000_000
export const DEFAULT_SCHEMA = "public"

export const DEFAULTS = {
  dedupeEnabled: true,
  cacheEnabled: true,
  cacheAuthenticated: false,
  cacheStrict: false,
  ttlSeconds: DEFAULT_TTL_SECONDS,
  staleWhileRevalidate: 0,
  maxEntries: DEFAULT_MAX_ENTRIES,
  warnOnLargeResponses: true,
  largeResponseWarningBytes: DEFAULT_LARGE_RESPONSE_BYTES,
  onExceeded: "429" as const,
  protectionStrict: false,
  debug: false,
} as const
