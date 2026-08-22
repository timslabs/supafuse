export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function bodyByteLength(body: ArrayBuffer | string): number {
  if (typeof body === "string") {
    return new TextEncoder().encode(body).byteLength
  }
  return body.byteLength
}

export function bodyToArrayBuffer(body: ArrayBuffer | string): ArrayBuffer {
  if (typeof body === "string") {
    const bytes = new TextEncoder().encode(body)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  }
  return body
}
