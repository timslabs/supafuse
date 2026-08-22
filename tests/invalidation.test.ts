import { describe, expect, it } from "vitest"
import {
  anonHeaders,
  createMockFetch,
  createTestGuard,
  jsonResponse,
  restUrl,
} from "./helpers"

describe("mutation invalidation", () => {
  it("invalidates cached reads for a table after a successful delete", async () => {
    const mock = createMockFetch((request) => {
      if (request.method === "DELETE") {
        return new Response(null, { status: 204 })
      }
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products", "category=eq.mobile"), {
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products", "category=eq.laptop"), {
      headers: anonHeaders(),
    })
    expect(mock.calls).toBe(2)

    await guard.fetch(restUrl("products", "id=eq.4"), {
      method: "DELETE",
      headers: anonHeaders(),
    })

    await guard.fetch(restUrl("products", "category=eq.mobile"), {
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products", "category=eq.laptop"), {
      headers: anonHeaders(),
    })

    expect(mock.calls).toBe(5)
    expect(guard.controller.stats().invalidations).toBe(1)
  })

  it("invalidates insert, update, and upsert writes", async () => {
    let products = [{ id: 1 }]
    const mock = createMockFetch((request) => {
      if (request.method === "GET") {
        return jsonResponse(products)
      }
      if (request.method === "POST") {
        products = [...products, { id: 2 }]
        return jsonResponse({ id: 2 }, { status: 201 })
      }
      if (request.method === "PATCH") {
        return jsonResponse({ id: 1 })
      }
      if (request.method === "PUT") {
        return jsonResponse({ id: 1 })
      }
      return jsonResponse(products)
    })
    const guard = createTestGuard(mock)
    const url = restUrl("products")

    await guard.fetch(url, { headers: anonHeaders() })
    await guard.fetch(url, { method: "POST", headers: anonHeaders(), body: "{}" })
    await guard.fetch(url, { headers: anonHeaders() })
    await guard.fetch(url, { method: "PATCH", headers: anonHeaders(), body: "{}" })
    await guard.fetch(url, { headers: anonHeaders() })
    await guard.fetch(url, { method: "PUT", headers: anonHeaders(), body: "{}" })
    await guard.fetch(url, { headers: anonHeaders() })

    expect(mock.calls).toBe(7)
  })

  it("does not invalidate when a mutation fails", async () => {
    const mock = createMockFetch((request) => {
      if (request.method === "DELETE") {
        return jsonResponse({ message: "nope" }, { status: 400 })
      }
      return jsonResponse([{ id: 1 }])
    })
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), {
      method: "DELETE",
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
    expect(guard.controller.stats().invalidations).toBe(0)
  })

  it("invalidates every cached page for the mutated table", async () => {
    const mock = createMockFetch((request) => {
      if (request.method === "POST") {
        return jsonResponse({ id: 99 }, { status: 201 })
      }
      return jsonResponse([{ page: request.url }])
    })
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("products", "limit=20&offset=0"), {
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products", "limit=20&offset=20"), {
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products"), {
      method: "POST",
      headers: anonHeaders(),
      body: "{}",
    })
    await guard.fetch(restUrl("products", "limit=20&offset=0"), {
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("products", "limit=20&offset=20"), {
      headers: anonHeaders(),
    })

    expect(mock.calls).toBe(5)
  })

  it("does not invalidate a different table", async () => {
    const mock = createMockFetch((request) => {
      if (request.method === "DELETE") {
        return new Response(null, { status: 204 })
      }
      return jsonResponse([{ ok: true }])
    })
    const guard = createTestGuard(mock)

    await guard.fetch(restUrl("categories"), { headers: anonHeaders() })
    await guard.fetch(restUrl("products"), {
      method: "DELETE",
      headers: anonHeaders(),
    })
    await guard.fetch(restUrl("categories"), { headers: anonHeaders() })

    expect(mock.calls).toBe(2)
  })
})
