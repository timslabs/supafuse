export const SEMANTIC_HEADER_NAMES = [
  "accept",
  "accept-profile",
  "content-profile",
  "prefer",
  "range",
  "range-unit",
] as const

export function headersToRecord(
  headers: Headers | Record<string, string> | undefined
): Record<string, string> {
  const record: Record<string, string> = {}
  if (!headers) {
    return record
  }

  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      record[key.toLowerCase()] = value
    })
    return record
  }

  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      record[key.toLowerCase()] = value
    }
  }
  return record
}

export function getHeader(
  headers: Record<string, string>,
  name: string
): string | undefined {
  return headers[name.toLowerCase()]
}

export function normalizePreferHeader(value: string): string {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
    .join(",")
}

export function pickSemanticHeaders(
  headers: Record<string, string>
): Record<string, string> {
  const semantic: Record<string, string> = {}

  for (const name of SEMANTIC_HEADER_NAMES) {
    const value = headers[name]
    if (!value) {
      continue
    }
    semantic[name] =
      name === "prefer" ? normalizePreferHeader(value) : value.trim()
  }

  return semantic
}

export function canonicalizeSemanticHeaders(
  headers: Record<string, string>
): string {
  return Object.keys(headers)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => `${key}:${headers[key]}`)
    .join("&")
}
