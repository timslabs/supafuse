import { describe, expect, it, vi } from "vitest"
import { resolveGuardConfig } from "../src/config/resolveConfig"
import { createGuardedFetch } from "../src/fetch/createGuardedFetch"
import { RealtimeInvalidator, type RealtimeHost } from "../src/realtime/RealtimeInvalidator"
import {
  PROJECT_URL,
  anonHeaders,
  createMockFetch,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("RealtimeInvalidator", () => {
  it("invalidates the changed table and ignores the rest", async () => {
    const changed: string[] = []
    const { host, emit } = createRealtimeHost()
    const invalidator = new RealtimeInvalidator(host, {
      schemas: ["public"],
      onTableChange: (table, schema) => {
        changed.push(`${schema}.${table}`)
      },
    })

    invalidator.start()
    emit({ table: "products", schema: "public", eventType: "DELETE" })
    emit({ table: "categories", schema: "public", eventType: "INSERT" })

    expect(changed).toEqual(["public.products", "public.categories"])
    await invalidator.stop()
  })

  it("can subscribe to an explicit table list", async () => {
    const filters: Array<{ schema: string; table?: string }> = []
    const { host } = createRealtimeHost(filters)
    const invalidator = new RealtimeInvalidator(host, {
      schemas: ["public"],
      tables: ["products"],
      onTableChange: () => undefined,
    })

    invalidator.start()
    expect(filters).toEqual([{ schema: "public", table: "products" }])
  })

  it("clears cached reads when a Realtime change arrives", async () => {
    const { host, emit } = createRealtimeHost()
    const mock = createMockFetch(() => jsonResponse([{ id: 1 }]))
    const guard = createGuardedFetch(
      mock.fetch,
      resolveGuardConfig(PROJECT_URL, {
        cache: { realtimeInvalidation: true },
      })
    )
    guard.attachRealtime(host)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(mock.calls).toBe(1)

    emit({ table: "products", schema: "public", eventType: "UPDATE" })
    await vi.waitFor(() => {
      expect(guard.controller.stats().realtimeInvalidations).toBe(1)
    })

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    expect(mock.calls).toBe(2)
  })
})

function createRealtimeHost(filters: Array<{ schema: string; table?: string }> = []) {
  const listeners: Array<(payload: { table?: string; schema?: string }) => void> = []

  const host: RealtimeHost = {
    channel() {
      return {
        on(_type, filter, callback) {
          filters.push({ schema: filter.schema, table: filter.table })
          listeners.push(callback)
          return this
        },
        subscribe() {
          return "ok"
        },
      }
    },
    removeChannel() {
      return "ok"
    },
  }

  return {
    host,
    emit(payload: { table?: string; schema?: string; eventType?: string }) {
      for (const listener of listeners) {
        listener(payload)
      }
    },
  }
}
