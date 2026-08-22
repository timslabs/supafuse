import { describe, expect, it } from "vitest"
import {
  anonHeaders,
  createMockFetch,
  createTestGuard,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("inspector and advanced metrics", () => {
  it("exposes local inspect data and per-table stats", async () => {
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    const report = await guard.controller.inspect()
    const stats = guard.controller.stats()

    expect(report.adapter).toBe("memory")
    expect(report.realtime).toBe(false)
    expect(report.entries.length).toBe(1)
    expect(report.entries[0]?.table).toBe("products")
    expect(report.recentEvents.length).toBeGreaterThan(0)
    expect(stats.byTable.products?.hits).toBe(1)
    expect(stats.hitRate).toBeGreaterThan(0)
    expect(JSON.stringify(report)).not.toContain("Bearer ")
  })
})
