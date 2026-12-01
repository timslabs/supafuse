import type { AuthContext } from "../types"
import { sha256Hex } from "../utils/hash"
import { decodeJwtPayload, extractBearerToken } from "../utils/jwt"

const ANON_FINGERPRINT = "anon"
const PUBLISHABLE_KEY_PREFIX = "sb_publishable_"

export async function createAuthContext(
  authorization?: string
): Promise<AuthContext> {
  const token = extractBearerToken(authorization)
  if (!token) {
    return { kind: "anonymous", fingerprint: ANON_FINGERPRINT }
  }

  if (token.startsWith(PUBLISHABLE_KEY_PREFIX)) {
    return { kind: "anonymous", fingerprint: ANON_FINGERPRINT }
  }

  const payload = decodeJwtPayload(token)
  if (!payload) {
    return {
      kind: "unknown",
      fingerprint: await sha256Hex(token),
    }
  }

  const role = typeof payload.role === "string" ? payload.role : undefined
  const subject = typeof payload.sub === "string" ? payload.sub : undefined

  if (role === "service_role") {
    return {
      kind: "service_role",
      fingerprint: await sha256Hex(`service_role:${subject ?? "unknown"}`),
      subject,
    }
  }

  if (role === "anon" || (!subject && role !== "authenticated")) {
    return { kind: "anonymous", fingerprint: ANON_FINGERPRINT, subject }
  }

  const identity = [subject ?? "unknown", role ?? "authenticated"]
    .concat(typeof payload.aal === "string" ? [payload.aal] : [])
    .join(":")

  return {
    kind: "authenticated",
    fingerprint: await sha256Hex(identity),
    subject,
  }
}
