export function parseWindowSeconds(window: number | string): number {
  if (typeof window === "number") {
    if (!Number.isFinite(window) || window <= 0) {
      throw new Error("[supafuse] protection.rateLimit.window must be a positive duration")
    }
    return Math.ceil(window)
  }

  const match = window.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/i)
  if (!match || !match[1] || !match[2]) {
    throw new Error(
      `[supafuse] Invalid rate-limit window "${window}". Use a number of seconds or "30s", "1m", "1h".`
    )
  }

  const amount = Number(match[1])
  const unit = match[2].toLowerCase()
  const seconds =
    unit === "ms" ? amount / 1000 : unit === "s" ? amount : unit === "m" ? amount * 60 : amount * 3600

  if (seconds <= 0) {
    throw new Error("[supafuse] protection.rateLimit.window must be a positive duration")
  }

  return Math.max(1, Math.ceil(seconds))
}
