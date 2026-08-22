import type { GuardOperation, GuardService } from "../types"
import { getHeader } from "../utils/headers"

export type IdentifiedResource = {
  service: GuardService
  table?: string
  schema?: string
  rpc?: string
  operation: GuardOperation
}

export function identifyService(pathname: string): GuardService {
  if (pathname === "/rest/v1" || pathname.startsWith("/rest/v1/")) {
    return "postgrest"
  }
  if (pathname.startsWith("/auth/v1")) {
    return "auth"
  }
  if (pathname.startsWith("/storage/v1")) {
    return "storage"
  }
  if (pathname.startsWith("/functions/v1")) {
    return "functions"
  }
  if (pathname.startsWith("/realtime/v1")) {
    return "realtime"
  }
  return "unknown"
}

export function identifyResource(
  method: string,
  pathname: string,
  headers: Record<string, string>,
  defaultSchema: string
): IdentifiedResource {
  const service = identifyService(pathname)
  if (service !== "postgrest") {
    return { service, operation: "unknown" }
  }

  const remainder = pathname.replace(/^\/rest\/v1\/?/, "")
  const schema = resolveSchema(method, headers, defaultSchema)

  if (!remainder) {
    return { service, schema, operation: "unknown" }
  }

  if (remainder.startsWith("rpc/")) {
    const rpc = remainder.slice(4).split("/")[0]
    return {
      service,
      schema,
      rpc,
      operation: "rpc",
    }
  }

  const table = remainder.split("/")[0]
  return {
    service,
    schema,
    table,
    operation: operationFromMethod(method),
  }
}

export function resolveSchema(
  method: string,
  headers: Record<string, string>,
  defaultSchema: string
): string {
  const acceptProfile = getHeader(headers, "accept-profile")
  const contentProfile = getHeader(headers, "content-profile")
  const upper = method.toUpperCase()

  if (upper === "GET" || upper === "HEAD") {
    return acceptProfile?.trim() || defaultSchema
  }

  return contentProfile?.trim() || acceptProfile?.trim() || defaultSchema
}

export function operationFromMethod(method: string): GuardOperation {
  switch (method.toUpperCase()) {
    case "GET":
    case "HEAD":
      return "select"
    case "POST":
      return "insert"
    case "PATCH":
      return "update"
    case "PUT":
      return "upsert"
    case "DELETE":
      return "delete"
    default:
      return "unknown"
  }
}

export function projectIdFromUrl(supabaseUrl: string): string {
  try {
    return new URL(supabaseUrl).host
  } catch {
    return supabaseUrl
  }
}
