import { describe, expect, it, vi } from "vitest"
import { createGuardedClient } from "../src/client/createGuardedClient"
import { ANON_KEY, PROJECT_URL, createMockFetch, jsonResponse } from "./helpers"

describe("createGuardedClient", () => {
  it("keeps the normal supabase-js query API", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1, name: "Phone" }]))
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    const { data, error } = await supabase.from("products").select("*")

    expect(error).toBeNull()
    expect(data).toEqual([{ id: 1, name: "Phone" }])
    expect(mock.calls).toBe(1)
  })

  it("dedupes identical concurrent client queries", async () => {
    const mock = createMockFetch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return jsonResponse([{ id: 1 }])
    })
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    const [first, second] = await Promise.all([
      supabase.from("products").select("*"),
      supabase.from("products").select("*"),
    ])

    expect(first.data).toEqual([{ id: 1 }])
    expect(second.data).toEqual([{ id: 1 }])
    expect(mock.calls).toBe(1)
    expect(supabase.guard.stats().dedupeHits).toBeGreaterThan(0)
  })

  it("exposes local stats without sending telemetry", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    await supabase.from("products").select("*")
    await supabase.from("products").select("*")

    const stats = supabase.guard.stats()
    expect(stats.cacheHits).toBe(1)
    expect(stats.networkRequests).toBe(1)
    expect(stats.estimatedBytesAvoided).toBeGreaterThan(0)
  })

  it("warns on large network responses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const payload = "x".repeat(100)
    const mock = createMockFetch(
      () =>
        new Response(payload, {
          status: 200,
          headers: { "content-type": "text/plain" },
        })
    )
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      protection: { largeResponseWarningBytes: 50 },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    await supabase.from("products").select("*")
    expect(warn).toHaveBeenCalled()
    expect(String(warn.mock.calls[0]?.[0])).toContain("Large Supabase response")
    warn.mockRestore()
  })

  it("attaches realtime invalidation and disconnects", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const supabase = createGuardedClient(PROJECT_URL, ANON_KEY, {
      global: { fetch: mock.fetch },
      cache: { realtimeInvalidation: true },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })

    const report = await supabase.guard.inspect()
    expect(report.realtime).toBe(true)
    await supabase.guard.disconnect()
    await supabase.guard.disconnect()
  })
})
