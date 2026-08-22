function padBase64(value: string): string {
  const remainder = value.length % 4
  return remainder === 0 ? value : value + "=".repeat(4 - remainder)
}

export function decodeBase64Url(value: string): string {
  const normalized = padBase64(value.replace(/-/g, "+").replace(/_/g, "/"))
  const binary = globalThis.atob(normalized)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

export function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return globalThis
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}
