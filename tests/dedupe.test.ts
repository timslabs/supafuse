import { describe, expect, it } from "vitest"
import {
  anonHeaders,
  createMockFetch,
  createTestGuard,
  delay,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("in-flight deduplication", () => {
  it("collapses identical concurrent GET requests into one network call", async () => {
    const mock = createMockFetch(async () => {
      await delay(40)
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock)

    const [a, b, c] = await Promise.all([
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
    ])

    expect(mock.calls).toBe(1)
    expect(await a.json()).toEqual([{ id: 1 }])
    expect(await b.json()).toEqual([{ id: 1 }])
    expect(await c.json()).toEqual([{ id: 1 }])
    expect(guard.controller.stats().dedupeHits).toBe(2)
  })

  it("does not dedupe different filters", async () => {
    const mock = createMockFetch(async (request) => {
      await delay(10)
      return jsonResponse([{ url: request.url }])
    })
    const guard = createTestGuard(mock)

    await Promise.all([
      guard.fetch(restUrl("users", "country=eq.IN"), { headers: anonHeaders() }),
      guard.fetch(restUrl("users", "country=eq.US"), { headers: anonHeaders() }),
    ])

    expect(mock.calls).toBe(2)
  })

  it("does not collapse concurrent identical inserts", async () => {
    const mock = createMockFetch(async () => {
      await delay(30)
      return jsonResponse({ id: 1 }, { status: 201 })
    })
    const guard = createTestGuard(mock)

    await Promise.all([
      guard.fetch(restUrl("products"), {
        method: "POST",
        headers: anonHeaders(),
        body: "{}",
      }),
      guard.fetch(restUrl("products"), {
        method: "POST",
        headers: anonHeaders(),
        body: "{}",
      }),
    ])

    expect(mock.calls).toBe(2)
  })

  it("does not collapse concurrent identical RPCs", async () => {
    const mock = createMockFetch(async () => {
      await delay(30)
      return jsonResponse({ ok: true })
    })
    const guard = createTestGuard(mock)

    await Promise.all([
      guard.fetch(restUrl("rpc/get_stats"), {
        method: "POST",
        headers: anonHeaders(),
        body: "{}",
      }),
      guard.fetch(restUrl("rpc/get_stats"), {
        method: "POST",
        headers: anonHeaders(),
        body: "{}",
      }),
    ])

    expect(mock.calls).toBe(2)
  })

  it("does not collapse concurrent reads when dedupe is disabled", async () => {
    const mock = createMockFetch(async () => {
      await delay(30)
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock, { dedupe: false })

    await Promise.all([
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
    ])

    expect(mock.calls).toBe(2)
  })

  it("does not reuse an in-flight request after it completes", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock, { cache: false })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
  })

  it("propagates a failed network request to every waiter", async () => {
    const mock = createMockFetch(async () => {
      await delay(15)
      throw new Error("network down")
    })
    const guard = createTestGuard(mock)

    const results = await Promise.allSettled([
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
    ])

    expect(results.every((result) => result.status === "rejected")).toBe(true)
    expect(mock.calls).toBe(1)
  })

  it("lets remaining callers finish when one abort signal fires", async () => {
    const controller = new AbortController()
    const mock = createMockFetch(async () => {
      await delay(40)
      return jsonResponse([{ id: 7 }])
    })
    const guard = createTestGuard(mock)

    const aborted = guard.fetch(restUrl("products"), {
      headers: anonHeaders(),
      signal: controller.signal,
    })
    const surviving = guard.fetch(restUrl("products"), { headers: anonHeaders() })

    controller.abort()

    await expect(aborted).rejects.toMatchObject({ name: "AbortError" })
    expect(await (await surviving).json()).toEqual([{ id: 7 }])
    expect(mock.calls).toBe(1)
  })

  it("gives each consumer an independent readable body", async () => {
    const mock = createMockFetch(async () => {
      await delay(10)
      return jsonResponse([{ ok: true }])
    })
    const guard = createTestGuard(mock)

    const [first, second] = await Promise.all([
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
      guard.fetch(restUrl("products"), { headers: anonHeaders() }),
    ])

    expect(await first.json()).toEqual([{ ok: true }])
    expect(await second.json()).toEqual([{ ok: true }])
  })
})
