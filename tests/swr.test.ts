import { describe, expect, it, vi } from "vitest"
import {
  anonHeaders,
  createMockFetch,
  createTestGuard,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("stale-while-revalidate", () => {
  it("returns the stale body immediately and refreshes in the background", async () => {
    let version = 1
    const mock = createMockFetch(() => jsonResponse([{ version }]))
    const guard = createTestGuard(mock, {
      cache: { ttl: 1, staleWhileRevalidate: 30 },
    })

    const first = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(await first.json()).toEqual([{ version: 1 }])
    expect(mock.calls).toBe(1)

    version = 2
    await new Promise((resolve) => setTimeout(resolve, 1100))

    const stale = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(await stale.json()).toEqual([{ version: 1 }])
    expect(guard.controller.stats().staleHits).toBe(1)

    await vi.waitFor(() => {
      expect(mock.calls).toBe(2)
    })

    const fresh = await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(await fresh.json()).toEqual([{ version: 2 }])
    expect(mock.calls).toBe(2)
    expect(guard.controller.stats().revalidations).toBe(1)
  })
})
