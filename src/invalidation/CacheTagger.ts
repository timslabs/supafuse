import type { NormalizedRequest, RequestClassification } from "../types"

export function createCacheTags(
  request: NormalizedRequest,
  classification: RequestClassification,
  projectId: string
): string[] {
  const tags = [`project:${projectId}`, `user:${request.auth.fingerprint}`]

  if (classification.schema) {
    tags.push(`schema:${classification.schema}`)
  }

  if (classification.table) {
    tags.push(tableTag(classification.table, classification.schema))
    tags.push(`table:${classification.table}`)
  }

  if (classification.operation) {
    tags.push(`operation:${classification.operation}`)
  }

  return [...new Set(tags)]
}

export function tableTag(table: string, schema?: string): string {
  return schema ? `table:${schema}.${table}` : `table:${table}`
}

export function mutationTags(classification: RequestClassification): string[] {
  if (!classification.table) {
    return []
  }

  const tags = [tableTag(classification.table, classification.schema)]
  if (classification.schema) {
    tags.push(`table:${classification.table}`)
  }
  return [...new Set(tags)]
}
