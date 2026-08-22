import type { CacheEntry } from "../types"
import { bodyToArrayBuffer } from "../utils/bytes"

type SerializedEntry = Omit<CacheEntry, "body"> & {
  body: string
}

export function serializeCacheEntry(entry: CacheEntry): string {
  const serialized: SerializedEntry = {
    ...entry,
    body: arrayBufferToBase64(bodyToArrayBuffer(entry.body)),
  }
  return JSON.stringify(serialized)
}

export function deserializeCacheEntry(value: string): CacheEntry | null {
  try {
    const parsed = JSON.parse(value) as SerializedEntry
    if (!parsed || typeof parsed !== "object" || typeof parsed.body !== "string") {
      return null
    }
    return {
      ...parsed,
      body: base64ToArrayBuffer(parsed.body),
    }
  } catch {
    return null
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return globalThis.btoa(binary)
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = globalThis.atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}
