import { describe, expect, it } from "vitest"
import { resolveGuardConfig } from "../src/config/resolveConfig"
import { classifyRequest } from "../src/fetch/requestClassifier"
import { identifyResource, identifyService } from "../src/request/identifyTable"
import { normalizeRequest } from "../src/request/normalizeRequest"
import {
  PROJECT_URL,
  anonHeaders,
  restUrl,
  serviceRoleToken,
  userHeaders,
} from "./helpers"

describe("request classification", () => {
  it("identifies PostgREST tables and RPC paths", () => {
    expect(identifyService("/rest/v1/products")).toBe("postgrest")
    expect(identifyService("/auth/v1/token")).toBe("auth")
    expect(identifyService("/storage/v1/object")).toBe("storage")
    expect(identifyService("/functions/v1/hello")).toBe("functions")

    expect(
      identifyResource("GET", "/rest/v1/products", {}, "public")
    ).toMatchObject({
      table: "products",
      operation: "select",
      schema: "public",
    })

    expect(
      identifyResource("POST", "/rest/v1/rpc/get_stats", {}, "public")
    ).toMatchObject({
      operation: "rpc",
      rpc: "get_stats",
    })
  })

  it("uses Accept-Profile and Content-Profile for schema namespaces", () => {
    expect(
      identifyResource("GET", "/rest/v1/products", { "accept-profile": "shop" }, "public")
    ).toMatchObject({ schema: "shop", table: "products" })

    expect(
      identifyResource(
        "DELETE",
        "/rest/v1/products",
        { "content-profile": "shop" },
        "public"
      )
    ).toMatchObject({ schema: "shop", operation: "delete" })
  })

  it("classifies anonymous GET as cacheable and dedupable by default", async () => {
    const request = await normalizeRequest(restUrl("products"), {
      headers: anonHeaders(),
    })
    const classification = classifyRequest(
      request,
      resolveGuardConfig(PROJECT_URL)
    )

    expect(classification).toMatchObject({
      service: "postgrest",
      operation: "select",
      table: "products",
      cacheable: true,
      dedupable: true,
    })
  })

  it("treats an sb_publishable key as anonymous and leaves sb_secret uncached", async () => {
    const publishable = await normalizeRequest(restUrl("products"), {
      headers: {
        authorization: "Bearer sb_publishable_example",
        apikey: "sb_publishable_example",
      },
    })
    const secret = await normalizeRequest(restUrl("products"), {
      headers: {
        authorization: "Bearer sb_secret_example",
        apikey: "sb_secret_example",
      },
    })
    const config = resolveGuardConfig(PROJECT_URL)

    expect(publishable.auth).toMatchObject({ kind: "anonymous", fingerprint: "anon" })
    expect(classifyRequest(publishable, config).cacheable).toBe(true)
    expect(secret.auth.kind).toBe("unknown")
    expect(classifyRequest(secret, config).cacheable).toBe(false)
  })

  it("does not cache authenticated reads unless opted in", async () => {
    const request = await normalizeRequest(restUrl("orders"), {
      headers: userHeaders("user-a"),
    })

    const conservative = classifyRequest(request, resolveGuardConfig(PROJECT_URL))
    expect(conservative.cacheable).toBe(false)
    expect(conservative.dedupable).toBe(true)

    const optedIn = classifyRequest(
      request,
      resolveGuardConfig(PROJECT_URL, { cache: { cacheAuthenticated: true } })
    )
    expect(optedIn.cacheable).toBe(true)
  })

  it("never caches service-role or RPC or mutations", async () => {
    const service = await normalizeRequest(restUrl("products"), {
      headers: {
        authorization: `Bearer ${serviceRoleToken()}`,
        apikey: "service",
      },
    })
    const rpc = await normalizeRequest(`${PROJECT_URL}/rest/v1/rpc/secret_fn`, {
      method: "POST",
      headers: anonHeaders(),
      body: "{}",
    })
    const insert = await normalizeRequest(restUrl("products"), {
      method: "POST",
      headers: anonHeaders(),
      body: JSON.stringify({ name: "Phone" }),
    })

    const config = resolveGuardConfig(PROJECT_URL)
    expect(classifyRequest(service, config).cacheable).toBe(false)
    expect(classifyRequest(rpc, config).cacheable).toBe(false)
    expect(classifyRequest(insert, config).cacheable).toBe(false)
    expect(classifyRequest(insert, config).dedupable).toBe(false)
  })

  it("honors include and exclude table lists", async () => {
    const request = await normalizeRequest(restUrl("payments"), {
      headers: anonHeaders(),
    })

    expect(
      classifyRequest(
        request,
        resolveGuardConfig(PROJECT_URL, { cache: { excludeTables: ["payments"] } })
      ).cacheable
    ).toBe(false)

    expect(
      classifyRequest(
        request,
        resolveGuardConfig(PROJECT_URL, { cache: { includeTables: ["products"] } })
      ).cacheable
    ).toBe(false)

    expect(
      classifyRequest(
        request,
        resolveGuardConfig(PROJECT_URL, {
          cache: { includeTables: ["public.payments"] },
        })
      ).cacheable
    ).toBe(true)
  })
})
