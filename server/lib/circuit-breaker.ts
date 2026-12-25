export type CircuitState = "closed" | "open" | "half_open"

export interface CircuitBreakerOptions {
  name: string
  failureThreshold?: number
  windowMs?: number
  cooldownMs?: number
  halfOpenMaxProbes?: number
}

export class CircuitOpenError extends Error {
  readonly code = "CIRCUIT_OPEN"
  readonly dependency: string
  readonly retryAfterSeconds: number

  constructor(dependency: string, retryAfterSeconds: number) {
    super(`Service dependency "${dependency}" is temporarily degraded. Please try again in ${retryAfterSeconds}s.`)
    this.name = "CircuitOpenError"
    this.dependency = dependency
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export class CircuitBreaker {
  readonly name: string
  private readonly failureThreshold: number
  private readonly windowMs: number
  private readonly cooldownMs: number
  private readonly halfOpenMaxProbes: number

  private state: CircuitState = "closed"
  private failureTimestamps: number[] = []
  private openedAt = 0
  private halfOpenProbes = 0
  private totalSuccess = 0
  private totalFailures = 0
  private totalRejected = 0
  private lastError: string | null = null
  private lastTransitionAt = new Date().toISOString()

  constructor(opts: CircuitBreakerOptions) {
    this.name = opts.name
    this.failureThreshold = Math.max(1, opts.failureThreshold ?? 5)
    this.windowMs = Math.max(5_000, opts.windowMs ?? 60_000)
    this.cooldownMs = Math.max(5_000, opts.cooldownMs ?? 30_000)
    this.halfOpenMaxProbes = Math.max(1, opts.halfOpenMaxProbes ?? 1)
  }

  private pruneWindow(now: number): void {
    const cutoff = now - this.windowMs
    while (this.failureTimestamps.length > 0 && this.failureTimestamps[0] < cutoff) {
      this.failureTimestamps.shift()
    }
  }

  private transition(next: CircuitState): void {
    if (this.state !== next) {
      this.state = next
      this.lastTransitionAt = new Date().toISOString()
    }
  }

  canExecute(): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now()
    if (this.state === "closed") return { allowed: true, retryAfterSeconds: 0 }
    if (this.state === "open") {
      const elapsed = now - this.openedAt
      if (elapsed >= this.cooldownMs) {
        this.transition("half_open")
        this.halfOpenProbes = 0
        return { allowed: true, retryAfterSeconds: 0 }
      }
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((this.cooldownMs - elapsed) / 1000)),
      }
    }
    if (this.halfOpenProbes < this.halfOpenMaxProbes) {
      this.halfOpenProbes += 1
      return { allowed: true, retryAfterSeconds: 0 }
    }
    return { allowed: false, retryAfterSeconds: 5 }
  }

  recordSuccess(): void {
    this.totalSuccess += 1
    if (this.state === "half_open" || this.state === "open") {
      this.failureTimestamps = []
      this.halfOpenProbes = 0
      this.lastError = null
      this.transition("closed")
    }
  }

  recordFailure(err?: unknown): void {
    const now = Date.now()
    this.totalFailures += 1
    this.lastError = err instanceof Error ? err.message.slice(0, 160) : String(err ?? "failure").slice(0, 160)
    this.pruneWindow(now)
    this.failureTimestamps.push(now)

    if (this.state === "half_open" || this.failureTimestamps.length >= this.failureThreshold) {
      this.openedAt = now
      this.halfOpenProbes = 0
      this.transition("open")
    }
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const check = this.canExecute()
    if (!check.allowed) {
      this.totalRejected += 1
      throw new CircuitOpenError(this.name, check.retryAfterSeconds)
    }
    try {
      const result = await fn()
      this.recordSuccess()
      return result
    } catch (err) {
      this.recordFailure(err)
      throw err
    }
  }

  reset(): void {
    this.failureTimestamps = []
    this.halfOpenProbes = 0
    this.openedAt = 0
    this.lastError = null
    this.transition("closed")
  }

  snapshot() {
    this.pruneWindow(Date.now())
    return {
      name: this.name,
      state: this.state,
      recentFailures: this.failureTimestamps.length,
      failureThreshold: this.failureThreshold,
      windowMs: this.windowMs,
      cooldownMs: this.cooldownMs,
      totalSuccess: this.totalSuccess,
      totalFailures: this.totalFailures,
      totalRejected: this.totalRejected,
      lastError: this.lastError,
      lastTransitionAt: this.lastTransitionAt,
    }
  }
}

const registry = new Map<string, CircuitBreaker>()

export function getCircuitBreaker(name: string, opts?: Omit<CircuitBreakerOptions, "name">): CircuitBreaker {
  let cb = registry.get(name)
  if (!cb) {
    cb = new CircuitBreaker({ name, ...opts })
    registry.set(name, cb)
  }
  return cb
}

// Pre-register HypeBite core dependency policies
getCircuitBreaker("cashfree", { failureThreshold: 4, windowMs: 60_000, cooldownMs: 45_000 })
getCircuitBreaker("pterodactyl", { failureThreshold: 5, windowMs: 60_000, cooldownMs: 30_000 })
getCircuitBreaker("discord", { failureThreshold: 5, windowMs: 60_000, cooldownMs: 30_000 })
getCircuitBreaker("email", { failureThreshold: 4, windowMs: 60_000, cooldownMs: 45_000 })
getCircuitBreaker("monitoring", { failureThreshold: 6, windowMs: 120_000, cooldownMs: 60_000 })

export function getAllCircuitBreakers() {
  return Array.from(registry.values()).map((cb) => cb.snapshot())
}
