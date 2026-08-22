import { decodeBase64Url } from "./base64"

export function decodeJwtPayload(
  token: string
): Record<string, unknown> | null {
  const parts = token.split(".")
  if (parts.length < 2 || !parts[1]) {
    return null
  }

  try {
    const json = decodeBase64Url(parts[1])
    const parsed = JSON.parse(json) as unknown
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

export function extractBearerToken(authorization?: string): string | null {
  if (!authorization) {
    return null
  }

  const match = authorization.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() || authorization.trim()
}
