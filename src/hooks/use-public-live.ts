import * as React from "react"

export type PublicLiveTopic =
  | "hero"
  | "sections"
  | "settings"
  | "announcements"
  | "catalog"
  | "locations"
  | "mappings"
  | "policies"

type Listener = (topic: PublicLiveTopic) => void

let sharedEs: EventSource | null = null
const listeners = new Set<Listener>()

function ensureConnection() {
  if (typeof window === "undefined" || sharedEs) return
  try {
    const es = new EventSource("/api/public/live")
    es.addEventListener("update", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { topic?: PublicLiveTopic }
        if (!data.topic) return
        for (const fn of listeners) fn(data.topic)
      } catch {}
    })
    es.onerror = () => {
      // Browser EventSource reconnects automatically with backoff
    }
    sharedEs = es
  } catch {}
}

/**
 * Subscribes to live public website updates over a single shared SSE connection.
 * Refetches silently whenever an Owner publishes changes in /admin.
 */
export function usePublicLive(topics: PublicLiveTopic[], onUpdate: () => void) {
  const cbRef = React.useRef(onUpdate)
  const topicsKey = topics.join(",")
  cbRef.current = onUpdate

  React.useEffect(() => {
    const allowed = new Set(topicsKey.split(",") as PublicLiveTopic[])
    const handler: Listener = (topic) => {
      if (allowed.has(topic)) cbRef.current()
    }
    listeners.add(handler)
    ensureConnection()
    return () => {
      listeners.delete(handler)
      if (listeners.size === 0 && sharedEs) {
        sharedEs.close()
        sharedEs = null
      }
    }
  }, [topicsKey])
}
