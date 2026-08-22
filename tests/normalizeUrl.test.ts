import { describe, expect, it } from "vitest"
import { normalizeSearchParams, normalizeUrl } from "../src/request/normalizeUrl"

describe("URL normalization", () => {
  it("sorts query parameters without changing values", () => {
    const a = normalizeUrl("https://xyz.supabase.co/rest/v1/users?country=eq.IN&role=eq.admin")
    const b = normalizeUrl("https://xyz.supabase.co/rest/v1/users?role=eq.admin&country=eq.IN")

    expect(a.query).toBe(b.query)
    expect(a.query).toBe("country=eq.IN&role=eq.admin")
  })

  it("preserves repeated parameter order for the same key", () => {
    const params = new URLSearchParams()
    params.append("or", "(id.eq.1)")
    params.append("or", "(id.eq.2)")
    expect(normalizeSearchParams(params)).toBe("or=%28id.eq.1%29&or=%28id.eq.2%29")
  })

  it("keeps different filters distinct", () => {
    const india = normalizeUrl("https://xyz.supabase.co/rest/v1/users?country=eq.IN")
    const usa = normalizeUrl("https://xyz.supabase.co/rest/v1/users?country=eq.US")
    expect(india.query).not.toBe(usa.query)
  })

  it("keeps select, order, and pagination in the fingerprint surface", () => {
    const url = normalizeUrl(
      "https://xyz.supabase.co/rest/v1/products?select=id,name&order=name.asc&limit=20&offset=20"
    )
    expect(url.query).toContain("limit=20")
    expect(url.query).toContain("offset=20")
    expect(url.query).toContain("order=name.asc")
    expect(url.query).toContain("select=id%2Cname")
  })

  it("decodes pathnames", () => {
    const url = normalizeUrl("https://xyz.supabase.co/rest/v1/my%20table")
    expect(url.pathname).toBe("/rest/v1/my table")
  })
})
