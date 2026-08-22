import type {
  NormalizedRequest,
  RequestClassification,
  ResolvedGuardConfig,
} from "../types"
import { identifyResource } from "../request/identifyTable"

export function classifyRequest(
  request: NormalizedRequest,
  config: ResolvedGuardConfig
): RequestClassification {
  const resource = identifyResource(
    request.method,
    request.pathname,
    request.rawHeaders,
    config.defaultSchema
  )

  const isRead =
    resource.service === "postgrest" &&
    (request.method === "GET" || request.method === "HEAD") &&
    resource.operation === "select"

  const dedupable = config.dedupeEnabled && isRead
  const cacheable = config.cacheEnabled && isRead && isCacheEligible(request, resource, config)

  return {
    service: resource.service,
    method: request.method,
    table: resource.table,
    schema: resource.schema,
    rpc: resource.rpc,
    operation: resource.operation,
    cacheable,
    dedupable,
  }
}

function isCacheEligible(
  request: NormalizedRequest,
  resource: ReturnType<typeof identifyResource>,
  config: ResolvedGuardConfig
): boolean {
  if (resource.service !== "postgrest") {
    return false
  }

  if (resource.operation !== "select") {
    return false
  }

  if (resource.rpc) {
    return false
  }

  if (!resource.table) {
    return false
  }

  if (request.auth.kind === "service_role") {
    return false
  }

  if (request.auth.kind !== "anonymous" && !config.cacheAuthenticated) {
    return false
  }

  if (config.excludeTables && tableListed(resource.table, resource.schema, config.excludeTables)) {
    return false
  }

  if (config.includeTables && !tableListed(resource.table, resource.schema, config.includeTables)) {
    return false
  }

  return true
}

export function tableListed(
  table: string,
  schema: string | undefined,
  list: string[]
): boolean {
  const qualified = schema ? `${schema}.${table}` : table
  return list.some((item) => item === table || item === qualified)
}
