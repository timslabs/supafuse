import { CacheManager } from "../cache/CacheManager"
import { PendingRequestStore } from "../dedupe/PendingRequestStore"
import { createCacheTags, mutationTags } from "../invalidation/CacheTagger"
import { EventLog, GuardMetrics } from "../metrics/GuardMetrics"
import { ProtectionGate } from "../protection/ProtectionGate"
import { createLimitResponse } from "../protection/rateLimitResponse"
import { createRequestFingerprint } from "../request/createRequestFingerprint"
import { normalizeRequest } from "../request/normalizeRequest"
import {
  RealtimeInvalidator,
  type RealtimeHost,
} from "../realtime/RealtimeInvalidator"
import type {
  GuardController,
  GuardEvent,
  NormalizedRequest,
  RequestClassification,
  ResolvedGuardConfig,
} from "../types"
import { formatBytes } from "../utils/bytes"
import { randomRequestId } from "../utils/hash"
import { getHeader } from "../utils/headers"
import {
  bufferResponse,
  bufferedToResponse,
  isSuccessfulMutationStatus,
  isSuccessfulReadStatus,
} from "../utils/response"
import { classifyRequest } from "./requestClassifier"

export type GuardedFetchContext = {
  fetch: typeof fetch
  metrics: GuardMetrics
  controller: GuardController
  attachRealtime(host: RealtimeHost): void
}

export function createGuardedFetch(
  baseFetch: typeof fetch,
  config: ResolvedGuardConfig
): GuardedFetchContext {
  const metrics = new GuardMetrics()
  const events = new EventLog()
  const pending = new PendingRequestStore()
  const gate = new ProtectionGate(config)
  const cache = new CacheManager(
    config.adapter,
    config.hooks,
    config.cacheStrict,
    config.staleWhileRevalidate
  )
  let realtime: RealtimeInvalidator | undefined

  const record = (event: GuardEvent) => {
    events.push(event)
  }

  const invalidateTags = async (
    tags: string[],
    event: { requestId: string; table?: string; source?: GuardEvent["source"] }
  ) => {
    const count = await cache.invalidate(tags, event)
    if (count > 0) {
      if (event.source === "realtime") {
        metrics.realtimeInvalidate(event.table)
      } else {
        metrics.invalidate(1, event.table)
      }
    }
    if (count > 0) {
      record({ ...event, tags })
    }
  }

  const controller: GuardController = {
    stats: () => metrics.snapshot(),
    inspect: async () => ({
      adapter: config.adapter.name ?? "custom",
      realtime: Boolean(config.realtimeInvalidation),
      cache: {
        enabled: config.cacheEnabled,
        ttlSeconds: config.ttlSeconds,
        staleWhileRevalidate: config.staleWhileRevalidate,
        cacheAuthenticated: config.cacheAuthenticated,
      },
      protection: {
        rateLimit: config.rateLimit
          ? {
              requests: config.rateLimit.requests,
              windowSeconds: config.rateLimit.windowSeconds,
              count: config.rateLimit.count,
            }
          : false,
        maxConcurrentRequests: config.maxConcurrentRequests,
        onExceeded: config.onExceeded,
      },
      stats: metrics.snapshot(),
      recentEvents: events.list(),
      entries: await cache.inspect(),
    }),
    resetStats: () => {
      metrics.reset()
      events.clear()
    },
    invalidate: async (tags) => {
      await invalidateTags(tags, { requestId: "manual", source: "manual" })
    },
    invalidateTable: async (table, schema = config.defaultSchema) => {
      await invalidateTags([`table:${schema}.${table}`, `table:${table}`], {
        requestId: "manual",
        table,
        source: "manual",
      })
    },
    clearCache: () => cache.clear(),
    disconnect: async () => {
      await realtime?.stop()
      realtime = undefined
    },
  }

  const revalidate = (
    request: NormalizedRequest,
    classification: RequestClassification,
    cacheKey: string,
    requestId: string
  ) => {
    if (pending.get(cacheKey)) {
      return
    }

    void gate
      .authorize(request, classification, {
        rate: config.rateLimit ? config.rateLimit.count !== "all" : false,
        concurrency: true,
        budget: true,
      })
      .then((decision) => {
        if (!decision.allowed) {
          return
        }
        startRevalidate(request, classification, cacheKey, requestId)
      })
      .catch((error) => {
        config.hooks.onError?.({
          requestId,
          table: classification.table,
          cacheKey,
          source: "swr",
          error,
        })
      })
  }

  const startRevalidate = (
    request: NormalizedRequest,
    classification: RequestClassification,
    cacheKey: string,
    requestId: string
  ) => {
    if (pending.get(cacheKey)) {
      return
    }

    metrics.revalidate(classification.table)
    config.hooks.onRevalidate?.({
      requestId,
      table: classification.table,
      schema: classification.schema,
      operation: classification.operation,
      cacheKey,
      source: "swr",
    })
    record({
      requestId,
      table: classification.table,
      operation: classification.operation,
      cacheKey,
      source: "swr",
    })

    const inflight = pending.start(cacheKey, async (signal) => {
      gate.acquire()
      try {
        const response = await baseFetch(request.url, {
          method: request.method,
          headers: request.rawHeaders,
          body: request.body ?? undefined,
          signal,
        })
        return bufferResponse(response)
      } finally {
        gate.release()
      }
    })

    void inflight.join().then(async (buffered) => {
      metrics.network(buffered.body.byteLength, classification.table)
      await gate.recordNetworkBytes(request, classification, buffered.body.byteLength)
      if (classification.cacheable && isSuccessfulReadStatus(buffered.status)) {
        await cache.set(
          cacheKey,
          buffered,
          createCacheTags(request, classification, config.projectId),
          config.ttlSeconds,
          classification
        )
      }
    }).catch((error) => {
      config.hooks.onError?.({
        requestId,
        table: classification.table,
        cacheKey,
        source: "swr",
        error,
      })
    })
  }

  const guardedFetch: typeof fetch = async (input, init) => {
    const startedAt = Date.now()
    const requestId = randomRequestId()
    const request = await normalizeRequest(input, init)
    const classification = classifyRequest(request, config)

    if (classification.service !== "postgrest") {
      metrics.intercept()
      metrics.network()
      return baseFetch(input, init)
    }

    metrics.intercept()
    warnBrowserRateLimit(config)

    if (config.rateLimit && config.rateLimit.count === "all") {
      const blocked = await rejectIfLimited(
        config,
        gate,
        metrics,
        record,
        request,
        classification,
        requestId,
        { rate: true, concurrency: false, budget: false }
      )
      if (blocked) {
        return blocked
      }
    }

    const cacheKey = await createRequestFingerprint(request, config)

    if (classification.cacheable) {
      const cached = await cache.get(cacheKey, {
        requestId,
        table: classification.table,
        schema: classification.schema,
      })
      if (cached) {
        const event = {
          requestId,
          table: classification.table,
          schema: classification.schema,
          operation: classification.operation,
          durationMs: Date.now() - startedAt,
          responseBytes: cached.buffered.body.byteLength,
          cacheKey,
          cacheHit: true,
          stale: cached.stale,
        }
        if (cached.stale) {
          metrics.staleHit(cached.buffered.body.byteLength, classification.table)
          revalidate(request, classification, cacheKey, requestId)
          debugLog(config, request, classification, "STALE", cached.buffered.body.byteLength)
        } else {
          metrics.cacheHit(cached.buffered.body.byteLength, classification.table)
          debugLog(config, request, classification, "HIT", cached.buffered.body.byteLength)
        }
        config.hooks.onCacheHit?.(event)
        record(event)
        return bufferedToResponse(cached.buffered)
      }

      metrics.cacheMiss(classification.table)
      const missEvent = {
        requestId,
        table: classification.table,
        schema: classification.schema,
        operation: classification.operation,
        cacheKey,
        cacheHit: false,
      }
      config.hooks.onCacheMiss?.(missEvent)
      record(missEvent)
    }

    if (classification.dedupable) {
      const existing = pending.get(cacheKey)
      if (existing) {
        const buffered = await existing.join(usableSignal(request.signal))
        metrics.dedupeHit(buffered.body.byteLength)
        const event = {
          requestId,
          table: classification.table,
          schema: classification.schema,
          operation: classification.operation,
          durationMs: Date.now() - startedAt,
          responseBytes: buffered.body.byteLength,
          cacheKey,
        }
        config.hooks.onDedupHit?.(event)
        record(event)
        debugLog(config, request, classification, "DEDUPED", buffered.body.byteLength)
        return bufferedToResponse(buffered)
      }
    }

    const blocked = await rejectIfLimited(
      config,
      gate,
      metrics,
      record,
      request,
      classification,
      requestId,
      {
        rate: config.rateLimit ? config.rateLimit.count !== "all" : false,
        concurrency: true,
        budget: true,
      }
    )
    if (blocked) {
      return blocked
    }

    const load = async (signal?: AbortSignal) => {
      gate.acquire()
      try {
        const response = await baseFetch(request.url, {
          method: request.method,
          headers: request.rawHeaders,
          body: request.body ?? undefined,
          signal,
        })
        return bufferResponse(response)
      } finally {
        gate.release()
      }
    }

    const buffered = classification.dedupable
      ? await pending
          .start(cacheKey, (signal) => load(signal))
          .join(usableSignal(request.signal))
      : await load(usableSignal(request.signal))
    const responseBytes = buffered.body.byteLength
    metrics.network(responseBytes, classification.table)
    await gate.recordNetworkBytes(request, classification, responseBytes)
    maybeWarnLargeResponse(config, request, classification, requestId, responseBytes)

    if (classification.cacheable && isSuccessfulReadStatus(buffered.status)) {
      await cache.set(
        cacheKey,
        buffered,
        createCacheTags(request, classification, config.projectId),
        config.ttlSeconds,
        classification
      )
    }

    if (isMutation(classification) && isSuccessfulMutationStatus(buffered.status)) {
      await invalidateTags(mutationTags(classification), {
        requestId,
        table: classification.table,
        source: "mutation",
      })
      debugLog(config, request, classification, "INVALIDATED", responseBytes)
    } else {
      debugLog(
        config,
        request,
        classification,
        classification.cacheable ? "MISS" : "NETWORK",
        responseBytes,
        Date.now() - startedAt
      )
    }

    return bufferedToResponse(buffered)
  }

  return {
    fetch: guardedFetch,
    metrics,
    controller,
    attachRealtime(host) {
      if (!config.realtimeInvalidation || realtime) {
        return
      }
      realtime = new RealtimeInvalidator(host, {
        schemas: config.realtimeInvalidation.schemas,
        tables: config.realtimeInvalidation.tables,
        onTableChange: async (table, schema) => {
          await invalidateTags([`table:${schema}.${table}`, `table:${table}`], {
            requestId: "realtime",
            table,
            source: "realtime",
          })
        },
        onError: (error) => {
          config.hooks.onError?.({
            requestId: "realtime",
            source: "realtime",
            error,
          })
        },
      })
      realtime.start()
    },
  }
}

function isMutation(classification: RequestClassification): boolean {
  return (
    classification.service === "postgrest" &&
    (classification.operation === "insert" ||
      classification.operation === "update" ||
      classification.operation === "delete" ||
      classification.operation === "upsert")
  )
}

function usableSignal(signal?: AbortSignal): AbortSignal | undefined {
  if (!signal || isNullSignal(signal)) {
    return undefined
  }
  return signal
}

function isNullSignal(signal: AbortSignal): boolean {
  return signal.aborted === false && typeof signal.addEventListener !== "function"
}

function maybeWarnLargeResponse(
  config: ResolvedGuardConfig,
  request: NormalizedRequest,
  classification: RequestClassification,
  requestId: string,
  responseBytes: number
) {
  if (!config.warnOnLargeResponses || responseBytes < config.largeResponseWarningBytes) {
    return
  }

  const event = {
    requestId,
    table: classification.table,
    schema: classification.schema,
    operation: classification.operation,
    responseBytes,
  }

  config.hooks.onLargeResponse?.(event)

  const prefer = getHeader(request.rawHeaders, "prefer")
  console.warn(
    [
      "[supafuse] Large Supabase response detected.",
      "",
      `Table: ${classification.table ?? "unknown"}`,
      `Size: ${formatBytes(responseBytes)}`,
      prefer ? `Prefer: ${prefer}` : undefined,
      "",
      "Consider:",
      "- selecting fewer columns",
      "- adding pagination",
      "- reducing nested relationships",
      "- enabling caching",
    ]
      .filter(Boolean)
      .join("\n")
  )
}

let warnedBrowserLimit = false

function warnBrowserRateLimit(config: ResolvedGuardConfig) {
  if (
    warnedBrowserLimit ||
    typeof window === "undefined" ||
    (!config.rateLimit && !config.maxConcurrentRequests && !config.budget.maxRequestsPerMinute)
  ) {
    return
  }
  warnedBrowserLimit = true
  console.warn(
    "[supafuse] Rate limiting in the browser only protects this page. Put createGuardedClient on the server so every replica shares one budget and Supabase is not capped."
  )
}

async function rejectIfLimited(
  config: ResolvedGuardConfig,
  gate: ProtectionGate,
  metrics: GuardMetrics,
  record: (event: GuardEvent) => void,
  request: NormalizedRequest,
  classification: RequestClassification,
  requestId: string,
  checks: { rate?: boolean; concurrency?: boolean; budget?: boolean }
): Promise<Response | null> {
  if (
    !config.rateLimit &&
    !config.maxConcurrentRequests &&
    !config.budget.maxRequestsPerMinute &&
    !config.budget.maxBytesPerHour
  ) {
    return null
  }

  const decision = await gate.authorize(request, classification, checks)
  if (decision.allowed) {
    return null
  }

  const event: GuardEvent = {
    requestId,
    table: classification.table,
    schema: classification.schema,
    operation: classification.operation,
    source:
      decision.reason === "concurrency"
        ? "concurrency"
        : decision.reason === "rate_limit"
          ? "ratelimit"
          : "budget",
  }

  metrics.limited(decision.reason ?? "rate_limit")
  config.hooks.onRateLimited?.(event)
  record(event)

  if (config.onExceeded === "warn") {
    console.warn(
      `[supafuse] ${event.source} exceeded for ${classification.table ?? request.pathname} (onExceeded=warn)`
    )
    return null
  }

  debugLog(config, request, classification, "429", 0)
  return createLimitResponse(decision, event)
}

function debugLog(
  config: ResolvedGuardConfig,
  request: NormalizedRequest,
  classification: RequestClassification,
  outcome: string,
  responseBytes: number,
  durationMs?: number
) {
  if (!config.debug) {
    return
  }

  const parts = [
    "[supafuse]",
    request.method,
    classification.table ?? classification.rpc ?? request.pathname,
    outcome,
  ]
  if (durationMs != null) {
    parts.push(`network ${durationMs}ms`)
  }
  parts.push(formatBytes(responseBytes))
  console.info(parts.join(" "))
}
