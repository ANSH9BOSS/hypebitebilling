import { config } from "../config.ts"

const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json"

/**
 * Lightweight Discord Gateway v10 presence keeper (uses Node 22 built-in WebSocket).
 * Keeps the bot displayed as Online 24/7 with zero extra dependencies and intents=0.
 */
export function startDiscordPresence(): () => void {
  const token = config.DISCORD_BOT_TOKEN
  if (!token) return () => {}

  let stopped = false
  let ws: WebSocket | null = null
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let seq: number | null = null
  let reconnectDelayMs = 3_000

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const scheduleReconnect = () => {
    if (stopped) return
    clearTimers()
    const delay = reconnectDelayMs
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 60_000)
    reconnectTimer = setTimeout(connect, delay)
  }

  const connect = () => {
    if (stopped) return
    try {
      ws = new WebSocket(GATEWAY_URL)
    } catch (err) {
      console.error("[discord-presence] WebSocket init error:", (err as Error).message)
      scheduleReconnect()
      return
    }

    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          op: number
          s: number | null
          t: string | null
          d: Record<string, unknown> | null
        }

        if (typeof msg.s === "number") seq = msg.s

        // Hello: start heartbeat + send Identify
        if (msg.op === 10 && msg.d && typeof msg.d.heartbeat_interval === "number") {
          if (heartbeatTimer) clearInterval(heartbeatTimer)
          const interval = msg.d.heartbeat_interval
          const sendHb = () => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 1, d: seq }))
            }
          }
          setTimeout(sendHb, Math.floor(interval * 0.25))
          heartbeatTimer = setInterval(sendHb, interval)

          ws?.send(
            JSON.stringify({
              op: 2,
              d: {
                token,
                intents: 0,
                properties: {
                  os: "linux",
                  browser: "hypebite-billing",
                  device: "hypebite-billing",
                },
                presence: {
                  status: "online",
                  afk: false,
                  activities: [{ name: "billing.hypebite.host", type: 3 }],
                },
              },
            })
          )
        } else if (msg.op === 0 && msg.t === "READY") {
          reconnectDelayMs = 3_000
          const user = (msg.d?.user ?? {}) as { username?: string; id?: string }
          console.log(`[discord-presence] Online as ${user.username ?? "bot"} (${user.id ?? "?"})`)
        } else if (msg.op === 7 || msg.op === 9) {
          ws?.close()
        } else if (msg.op === 1) {
          if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 1, d: seq }))
        }
      } catch (err) {
        console.error("[discord-presence] Message parse error:", (err as Error).message)
      }
    })

    ws.addEventListener("close", (ev) => {
      if (stopped) return
      console.warn(`[discord-presence] Closed (code ${ev.code}), reconnecting...`)
      scheduleReconnect()
    })

    ws.addEventListener("error", () => {
      // close event handles reconnect
    })
  }

  connect()

  return () => {
    stopped = true
    clearTimers()
    try {
      ws?.close(1000, "shutdown")
    } catch {
      // ignore
    }
  }
}
