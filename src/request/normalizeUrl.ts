export type NormalizedUrl = {
  origin: string
  pathname: string
  query: string
}

export function normalizeUrl(input: string | URL): NormalizedUrl {
  const url = input instanceof URL ? input : new URL(input)
  return {
    origin: url.origin,
    pathname: decodeUriPath(url.pathname),
    query: normalizeSearchParams(url.searchParams),
  }
}

export function normalizeSearchParams(params: URLSearchParams): string {
  const keys = [...new Set(Array.from(params.keys()))].sort((a, b) =>
    a.localeCompare(b)
  )
  const normalized = new URLSearchParams()

  for (const key of keys) {
    for (const value of params.getAll(key)) {
      normalized.append(key, value)
    }
  }

  return normalized.toString()
}

function decodeUriPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

export function rebuildUrl(origin: string, pathname: string, query: string): string {
  return query ? `${origin}${pathname}?${query}` : `${origin}${pathname}`
}
