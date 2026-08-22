import type { BufferedResponse } from "../types"
import { createAbortError } from "../utils/response"

type Executor = (signal: AbortSignal) => Promise<BufferedResponse>

export class InFlightRequest {
  readonly promise: Promise<BufferedResponse>
  private readonly controller = new AbortController()
  private subscribers = 0
  private unabortable = 0
  private settled = false

  constructor(executor: Executor) {
    this.promise = executor(this.controller.signal).finally(() => {
      this.settled = true
    })
  }

  async join(signal?: AbortSignal): Promise<BufferedResponse> {
    if (signal?.aborted) {
      throw createAbortError()
    }

    this.subscribers += 1
    if (!signal) {
      this.unabortable += 1
    }

    const onAbort = () => {
      this.subscribers -= 1
      this.maybeAbort()
    }

    signal?.addEventListener("abort", onAbort)

    try {
      if (!signal) {
        return await this.promise
      }

      return await raceWithAbort(this.promise, signal)
    } finally {
      signal?.removeEventListener("abort", onAbort)
      if (!signal?.aborted) {
        this.subscribers -= 1
        if (!signal) {
          this.unabortable -= 1
        }
      }
    }
  }

  private maybeAbort() {
    if (this.settled) {
      return
    }
    if (this.subscribers <= 0 && this.unabortable <= 0) {
      this.controller.abort()
    }
  }
}

export class PendingRequestStore {
  private readonly pending = new Map<string, InFlightRequest>()

  get(key: string): InFlightRequest | undefined {
    return this.pending.get(key)
  }

  start(key: string, executor: Executor): InFlightRequest {
    const existing = this.pending.get(key)
    if (existing) {
      return existing
    }

    const request = new InFlightRequest(executor)
    this.pending.set(key, request)
    request.promise
      .finally(() => {
        if (this.pending.get(key) === request) {
          this.pending.delete(key)
        }
      })
      .catch(() => {})
    return request
  }

  size(): number {
    return this.pending.size
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(createAbortError())
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError())
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      }
    )
  })
}
