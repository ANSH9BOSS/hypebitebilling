import type { Request, Response } from "express"

export type PublicLiveTopic =
  | "hero"
  | "sections"
  | "settings"
  | "announcements"
  | "catalog"
  | "locations"
  | "mappings"
  | "policies"

interface SseClient {
  id: number
  res: Response
}

let nextClientId = 1
let liveVersion = Date.now()
const clients = new Map<number, SseClient>()

export function getPublicLiveVersion(): number {
  return liveVersion
}

/**
 * Broadcasts a lightweight, public-safe invalidation event to all connected browsers.
 * Never includes private records, tokens, or admin data.
 */
export function broadcastPublicEvent(topic: PublicLiveTopic): void {
  liveVersion = Date.now()
  const payload = `event: update\ndata: ${JSON.stringify({ topic, version: liveVersion, at: new Date().toISOString() })}\n\n`
  for (const [id, client] of clients) {
    try {
      client.res.write(payload)
    } catch {
      clients.delete(id)
    }
  }
}

export function registerPublicLiveSse(req: Request, res: Response): void {
  // Cap simultaneous clients to protect memory on small VPS instances
  if (clients.size >= 500) {
    res.status(503).json({ error: "Live stream busy. Retry shortly." })
    return
  }

  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  const clientId = nextClientId++
  clients.set(clientId, { id: clientId, res })
  res.write(`event: connected\ndata: ${JSON.stringify({ version: liveVersion })}\n\n`)

  const heartbeat = setInterval(() => {
    try {
      res.write(": heartbeat\n\n")
    } catch {
      clearInterval(heartbeat)
      clients.delete(clientId)
    }
  }, 20_000)

  req.on("close", () => {
    clearInterval(heartbeat)
    clients.delete(clientId)
  })
}
