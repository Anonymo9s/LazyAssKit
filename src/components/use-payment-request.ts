"use client"

import { useRef } from "react"
import { apiFetch } from "./fetcher"

/** Retain a request key after ambiguous failures, discard only on confirmed success.
 * Kept in component memory, never patient details in browser persistent storage. */
export function usePaymentRequest() {
  const requests = useRef(new Map<string, { key: string; running?: Promise<unknown> }>())
  return (path: string, body: unknown): Promise<unknown> => {
    const fingerprint = JSON.stringify([path, body])
    const entry = requests.current.get(fingerprint) ?? { key: crypto.randomUUID() }
    if (entry.running) return entry.running
    requests.current.set(fingerprint, entry)
    entry.running = apiFetch(path, { method: "POST", body, headers: { "Idempotency-Key": entry.key } })
      .then((result) => { requests.current.delete(fingerprint); return result })
      .finally(() => { entry.running = undefined })
    return entry.running
  }
}
