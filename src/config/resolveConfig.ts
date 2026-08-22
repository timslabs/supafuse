import { MemoryCacheAdapter } from "../cache/MemoryCacheAdapter"
import { MemoryRateLimitStore } from "../protection/MemoryRateLimitStore"
import { parseWindowSeconds } from "../protection/window"
import type {
  CacheConfig,
  GuardOptions,
  RateLimitConfig,
  RealtimeInvalidationConfig,
  ResolvedGuardConfig,
} from "../types"
import { projectIdFromUrl } from "../request/identifyTable"
import { DEFAULTS, DEFAULT_SCHEMA } from "./defaults"

export function resolveGuardConfig(
  supabaseUrl: string,
  options: GuardOptions = {},
  defaultSchema = DEFAULT_SCHEMA
): ResolvedGuardConfig {
  const cacheOption = options.cache
  const dedupeOption = options.dedupe
  const protection = options.protection

  const cacheEnabled =
    cacheOption === false
      ? false
      : cacheOption === true || cacheOption == null
        ? DEFAULTS.cacheEnabled
        : cacheOption.enabled ?? DEFAULTS.cacheEnabled

  const cacheObject = typeof cacheOption === "object" ? cacheOption : undefined
  const rateLimitOption = protection?.rateLimit
  const protectionStore =
    (typeof rateLimitOption === "object" && rateLimitOption.store) ||
    new MemoryRateLimitStore()

  return {
    defaultSchema,
    projectId: projectIdFromUrl(supabaseUrl),
    dedupeEnabled:
      dedupeOption === false
        ? false
        : dedupeOption === true || dedupeOption == null
          ? DEFAULTS.dedupeEnabled
          : dedupeOption.enabled ?? DEFAULTS.dedupeEnabled,
    cacheEnabled,
    cacheAuthenticated: cacheObject?.cacheAuthenticated ?? DEFAULTS.cacheAuthenticated,
    cacheStrict: cacheObject?.strict ?? DEFAULTS.cacheStrict,
    ttlSeconds: cacheObject?.ttl ?? DEFAULTS.ttlSeconds,
    staleWhileRevalidate:
      cacheObject?.staleWhileRevalidate ?? DEFAULTS.staleWhileRevalidate,
    maxEntries: cacheObject?.maxEntries ?? DEFAULTS.maxEntries,
    includeTables: cacheObject?.includeTables,
    excludeTables: cacheObject?.excludeTables,
    adapter:
      cacheObject?.adapter ??
      new MemoryCacheAdapter({ maxEntries: cacheObject?.maxEntries ?? DEFAULTS.maxEntries }),
    realtimeInvalidation: resolveRealtime(cacheObject, defaultSchema),
    warnOnLargeResponses: protection?.warnOnLargeResponses ?? DEFAULTS.warnOnLargeResponses,
    largeResponseWarningBytes:
      protection?.largeResponseWarningBytes ?? DEFAULTS.largeResponseWarningBytes,
    protectionStore,
    rateLimit: resolveRateLimit(rateLimitOption, protectionStore),
    budget: {
      maxRequestsPerMinute: protection?.budget?.maxRequestsPerMinute,
      maxBytesPerHour: protection?.budget?.maxBytesPerHour,
    },
    maxConcurrentRequests: protection?.maxConcurrentRequests ?? false,
    onExceeded: protection?.onExceeded ?? DEFAULTS.onExceeded,
    protectionStrict: protection?.strict ?? DEFAULTS.protectionStrict,
    hooks: options.hooks ?? {},
    debug: options.debug ?? DEFAULTS.debug,
  }
}

function resolveRealtime(
  cacheObject: CacheConfig | undefined,
  defaultSchema: string
): ResolvedGuardConfig["realtimeInvalidation"] {
  const option = cacheObject?.realtimeInvalidation
  if (!option) {
    return false
  }

  if (option === true) {
    return { enabled: true, schemas: [defaultSchema], tables: [] }
  }

  const config = option as RealtimeInvalidationConfig
  if (config.enabled === false) {
    return false
  }

  return {
    enabled: true,
    schemas: config.schemas?.length ? config.schemas : [defaultSchema],
    tables: config.tables ?? [],
  }
}

function resolveRateLimit(
  option: RateLimitConfig | false | undefined,
  store: ResolvedGuardConfig["protectionStore"]
): ResolvedGuardConfig["rateLimit"] {
  if (!option) {
    return false
  }

  return {
    requests: option.requests,
    windowSeconds: parseWindowSeconds(option.window),
    scope: option.scope?.length ? option.scope : ["project", "user"],
    store: option.store ?? store,
    count: option.count ?? "network",
  }
}
