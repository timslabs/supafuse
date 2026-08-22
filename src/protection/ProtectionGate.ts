import type {
  NormalizedRequest,
  RequestClassification,
  ResolvedGuardConfig,
} from "../types"
import { createProtectionKey } from "./identity"
import type { LimitDecision } from "./rateLimitResponse"

export class ProtectionGate {
  private inFlight = 0

  constructor(private readonly config: ResolvedGuardConfig) {}

  async authorize(
    request: NormalizedRequest,
    classification: RequestClassification,
    checks: { rate?: boolean; concurrency?: boolean; budget?: boolean } = {
      rate: true,
      concurrency: true,
      budget: true,
    }
  ): Promise<LimitDecision> {
    if (checks.concurrency) {
      const concurrent = this.checkConcurrency()
      if (!concurrent.allowed) {
        return concurrent
      }
    }

    if (checks.rate) {
      const rate = await this.checkRateLimit(request, classification)
      if (!rate.allowed) {
        return rate
      }
    }

    if (checks.budget) {
      const budget = await this.checkRequestBudget(request, classification)
      if (!budget.allowed) {
        return budget
      }

      const bytes = await this.checkByteBudget(request, classification)
      if (!bytes.allowed) {
        return bytes
      }
    }

    return { allowed: true }
  }

  acquire() {
    if (this.config.maxConcurrentRequests) {
      this.inFlight += 1
    }
  }

  release() {
    if (this.config.maxConcurrentRequests && this.inFlight > 0) {
      this.inFlight -= 1
    }
  }

  async recordNetworkBytes(
    request: NormalizedRequest,
    classification: RequestClassification,
    bytes: number
  ) {
    const maxBytes = this.config.budget.maxBytesPerHour
    if (!maxBytes || bytes <= 0) {
      return
    }

    const store = this.config.protectionStore
    if (!store.add) {
      return
    }

    const key = `${createProtectionKey(
      this.config.projectId,
      request,
      classification,
      this.config.rateLimit ? this.config.rateLimit.scope : ["project"]
    )}|budget:bytes`
    try {
      await store.add(key, bytes, 3600)
    } catch (error) {
      this.config.hooks.onError?.({
        requestId: "protection-bytes",
        table: classification.table,
        source: "budget",
        error,
      })
      if (this.config.protectionStrict) {
        throw error
      }
    }
  }

  private checkConcurrency(): LimitDecision {
    const max = this.config.maxConcurrentRequests
    if (!max) {
      return { allowed: true }
    }
    if (this.inFlight >= max) {
      return {
        allowed: false,
        reason: "concurrency",
        limit: max,
        remaining: 0,
        retryAfterSeconds: 1,
      }
    }
    return { allowed: true }
  }

  private async checkRateLimit(
    request: NormalizedRequest,
    classification: RequestClassification
  ): Promise<LimitDecision> {
    const rateLimit = this.config.rateLimit
    if (!rateLimit) {
      return { allowed: true }
    }

    const key = createProtectionKey(
      this.config.projectId,
      request,
      classification,
      rateLimit.scope
    )

    try {
      const used = await rateLimit.store.increment(key, rateLimit.windowSeconds)
      if (used > rateLimit.requests) {
        return {
          allowed: false,
          reason: "rate_limit",
          limit: rateLimit.requests,
          remaining: 0,
          retryAfterSeconds: rateLimit.windowSeconds,
        }
      }
      return {
        allowed: true,
        remaining: Math.max(0, rateLimit.requests - used),
        limit: rateLimit.requests,
      }
    } catch (error) {
      this.config.hooks.onError?.({
        requestId: "protection-rate",
        table: classification.table,
        source: "ratelimit",
        error,
      })
      if (this.config.protectionStrict) {
        throw error
      }
      return { allowed: true }
    }
  }

  private async checkRequestBudget(
    request: NormalizedRequest,
    classification: RequestClassification
  ): Promise<LimitDecision> {
    const max = this.config.budget.maxRequestsPerMinute
    if (!max) {
      return { allowed: true }
    }

    const store = this.config.protectionStore
    const key = `${createProtectionKey(
      this.config.projectId,
      request,
      classification,
      this.config.rateLimit ? this.config.rateLimit.scope : ["project"]
    )}|budget:rpm`

    try {
      const used = await store.increment(key, 60)
      if (used > max) {
        return {
          allowed: false,
          reason: "budget",
          limit: max,
          remaining: 0,
          retryAfterSeconds: 60,
        }
      }
      return { allowed: true, remaining: Math.max(0, max - used), limit: max }
    } catch (error) {
      this.config.hooks.onError?.({
        requestId: "protection-budget",
        table: classification.table,
        source: "budget",
        error,
      })
      if (this.config.protectionStrict) {
        throw error
      }
      return { allowed: true }
    }
  }

  private async checkByteBudget(
    request: NormalizedRequest,
    classification: RequestClassification
  ): Promise<LimitDecision> {
    const max = this.config.budget.maxBytesPerHour
    const store = this.config.protectionStore
    if (!max || !store.peek) {
      return { allowed: true }
    }

    const key = `${createProtectionKey(
      this.config.projectId,
      request,
      classification,
      this.config.rateLimit ? this.config.rateLimit.scope : ["project"]
    )}|budget:bytes`

    try {
      const current = await store.peek(key)
      if (current >= max) {
        return {
          allowed: false,
          reason: "bytes",
          limit: max,
          remaining: 0,
          retryAfterSeconds: 3600,
        }
      }
      return { allowed: true, remaining: Math.max(0, max - current), limit: max }
    } catch (error) {
      this.config.hooks.onError?.({
        requestId: "protection-bytes",
        table: classification.table,
        source: "budget",
        error,
      })
      if (this.config.protectionStrict) {
        throw error
      }
      return { allowed: true }
    }
  }
}
