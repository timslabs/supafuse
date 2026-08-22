import { describe, expect, it } from "vitest"
import { createRequestFingerprint } from "../src/request/createRequestFingerprint"
import { normalizeRequest } from "../src/request/normalizeRequest"
import { PROJECT_URL, anonHeaders, restUrl, userHeaders } from "./helpers"

describe("request fingerprints", () => {
  it("normalizes equivalent query ordering to the same key", async () => {
    const a = await normalizeRequest(
      `${PROJECT_URL}/rest/v1/users?country=eq.IN&role=eq.admin`,
      { headers: anonHeaders() }
    )
    const b = await normalizeRequest(
      `${PROJECT_URL}/rest/v1/users?role=eq.admin&country=eq.IN`,
      { headers: anonHeaders() }
    )

    const config = { projectId: "xyzcompany.supabase.co" }
    expect(await createRequestFingerprint(a, config)).toBe(
      await createRequestFingerprint(b, config)
    )
  })

  it("treats different filters as different keys", async () => {
    const india = await normalizeRequest(restUrl("users", "country=eq.IN"), {
      headers: anonHeaders(),
    })
    const usa = await normalizeRequest(restUrl("users", "country=eq.US"), {
      headers: anonHeaders(),
    })

    const config = { projectId: "xyzcompany.supabase.co" }
    expect(await createRequestFingerprint(india, config)).not.toBe(
      await createRequestFingerprint(usa, config)
    )
  })

  it("includes range, prefer, and accept headers that change PostgREST semantics", async () => {
    const base = await normalizeRequest(restUrl("products"), { headers: anonHeaders() })
    const ranged = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders({ range: "0-19", "range-unit": "items" }),
    })
    const single = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders({ accept: "application/vnd.pgrst.object+json" }),
    })
    const counted = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders({ prefer: "count=exact" }),
    })

    const config = { projectId: "xyzcompany.supabase.co" }
    const keys = await Promise.all(
      [base, ranged, single, counted].map((request) =>
        createRequestFingerprint(request, config)
      )
    )

    expect(new Set(keys).size).toBe(4)
  })

  it("normalizes Prefer token order", async () => {
    const a = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders({ prefer: "count=exact,return=representation" }),
    })
    const b = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders({ prefer: "return=representation, count=exact" }),
    })

    const config = { projectId: "xyzcompany.supabase.co" }
    expect(await createRequestFingerprint(a, config)).toBe(
      await createRequestFingerprint(b, config)
    )
  })

  it("isolates different projects", async () => {
    const request = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders(),
    })

    const first = await createRequestFingerprint(request, {
      projectId: "project-a.supabase.co",
    })
    const second = await createRequestFingerprint(request, {
      projectId: "project-b.supabase.co",
    })
    expect(first).not.toBe(second)
  })

  it("isolates different auth contexts", async () => {
    const url = restUrl("orders")
    const userA = await normalizeRequest(url, { headers: userHeaders("user-a") })
    const userB = await normalizeRequest(url, { headers: userHeaders("user-b") })
    const anon = await normalizeRequest(url, { headers: anonHeaders() })

    const config = { projectId: "xyzcompany.supabase.co" }
    const keys = await Promise.all(
      [userA, userB, anon].map((request) => createRequestFingerprint(request, config))
    )

    expect(new Set(keys).size).toBe(3)
  })

  it("never puts the raw JWT into the cache key", async () => {
    const token = userHeaders("user-a").authorization
    const request = await normalizeRequest(restUrl("orders"), {
      headers: userHeaders("user-a"),
    })
    const key = await createRequestFingerprint(request, {
      projectId: "xyzcompany.supabase.co",
    })

    expect(key.startsWith("sf:v1:")).toBe(true)
    expect(key).not.toContain(token)
    expect(key).not.toContain("user-a")
  })

  it("treats GET and POST as different methods", async () => {
    const get = await normalizeRequest(restUrl("products"), {
      method: "GET",
      headers: anonHeaders(),
    })
    const post = await normalizeRequest(restUrl("products"), {
      method: "POST",
      headers: anonHeaders(),
      body: JSON.stringify({ name: "Phone" }),
    })

    const config = { projectId: "xyzcompany.supabase.co" }
    expect(await createRequestFingerprint(get, config)).not.toBe(
      await createRequestFingerprint(post, config)
    )
  })
})
