export { createGuardedClient } from "./client/createGuardedClient"
export type { GuardedSupabaseClient } from "./client/createGuardedClient"

export { createGuardedFetch } from "./fetch/createGuardedFetch"
export { MemoryCacheAdapter } from "./cache/MemoryCacheAdapter"
export {
  RedisCacheAdapter,
  createRedisCacheAdapter,
} from "./cache/RedisCacheAdapter"
export type { RedisLike } from "./cache/RedisCacheAdapter"
export {
  UpstashCacheAdapter,
  createUpstashCacheAdapter,
} from "./cache/UpstashCacheAdapter"
export type { UpstashCacheAdapterOptions } from "./cache/UpstashCacheAdapter"
export { classifyRequest } from "./fetch/requestClassifier"
export { createRequestFingerprint } from "./request/createRequestFingerprint"
export { normalizeUrl, normalizeSearchParams } from "./request/normalizeUrl"
export { RealtimeInvalidator } from "./realtime/RealtimeInvalidator"
export { MemoryRateLimitStore, createMemoryRateLimitStore } from "./protection/MemoryRateLimitStore"
export { RedisRateLimitStore, createRedisRateLimitStore } from "./protection/RedisRateLimitStore"

export type {
  AuthContext,
  AuthKind,
  BufferedResponse,
  CacheAdapter,
  CacheConfig,
  CacheEntry,
  CacheInspectEntry,
  DedupeConfig,
  GuardController,
  GuardedClientOptions,
  GuardEvent,
  GuardHooks,
  GuardInspectReport,
  GuardOperation,
  GuardOptions,
  GuardService,
  GuardStats,
  NormalizedRequest,
  ProtectionConfig,
  RateLimitConfig,
  RateLimitScope,
  RateLimitStore,
  RealtimeInvalidationConfig,
  RequestClassification,
  ResolvedGuardConfig,
  TableStats,
} from "./types"
