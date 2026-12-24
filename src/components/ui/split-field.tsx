/**
 * Split Field component
 * Original component by @renderloop — https://21st.dev/@renderloop/components/split-field
 * License: Apache-2.0 / Original component attribution preserved per @renderloop source.
 *
 * Keeps the exact geometry, SVG gooey filter, light sweep, frosted-glass styling,
 * spring physics, and checkmark reveal from @renderloop, extended for HypeBite Hosting:
 * - Starts blank and supports password-manager autofill.
 * - Accessible password visibility toggle while preserving dot-to-box animation.
 * - Skip-MFA return path when backend does not require authenticator verification.
 * - Secondary auth slot ("Continue with Discord") that hides smoothly on the MFA step.
 * - Paste, backspace, Escape, mobile numeric input, and reduced-motion compliance.
 */

"use client"

import { Eye, EyeOff } from "lucide-react"
import { animate, AnimatePresence, motion, useReducedMotion } from "motion/react"
import * as React from "react"

type Phase =
  | "idle"
  | "checking"
  | "denied"
  | "gathering"
  | "splitting"
  | "code"
  | "verifying"
  | "rejected"
  | "joining"
  | "done"
  | "returning"

export type SplitFieldPasswordResult =
  | boolean
  | {
      status: "mfa" | "complete" | "denied"
      message?: string
      codeDescription?: string
    }

export type SplitFieldCodeResult =
  | boolean
  | {
      ok: boolean
      message?: string
    }

const defaultCopy = {
  title: "Sign in to HypeBite",
  description: "All your servers in one console.",
  email: "Email",
  emailPlaceholder: "you@example.com",
  password: "Password",
  passwordPlaceholder: "Enter your password",
  showPassword: "Show password",
  hidePassword: "Hide password",
  forgot: "Forgot password?",
  submit: "Sign in",
  checking: "Checking",
  missingEmail: "Enter your email.",
  missingPassword: "Enter your password.",
  wrongPassword: "Invalid email or password. Try again.",
  codeTitle: "Two-step verification",
  codeDescription: "Enter the code from your authenticator app.",
  code: "Verification code",
  resend: "Resend code",
  resent: "Code sent",
  verify: "Verify",
  verifying: "Verifying",
  incomplete: "Enter the full code.",
  wrongCode: "That code did not match. Try again.",
  accepted: "Code accepted.",
  verified: "Verified",
  opening: "Signing you in",
  back: "Back to password",
}

export interface SplitFieldProps {
  /** Return `true` or `{ status: "mfa" }` to split into code boxes, `{ status: "complete" }` to skip MFA, or `false` / `{ status: "denied" }` to reject. */
  onPassword: (login: {
    email: string
    password: string
  }) => SplitFieldPasswordResult | Promise<SplitFieldPasswordResult>
  /** Return `true` (or `{ ok: true }`) when the code is right. */
  onCode: (code: string) => SplitFieldCodeResult | Promise<SplitFieldCodeResult>
  /** Called when the boxes have joined and the check mark is drawn (or when MFA is skipped). */
  onDone?: () => void
  /** Called when the person presses "Forgot password?". Without it the link is not shown. */
  onForgot?: () => void
  /** Called when the person asks for a new code. Without it the resend button is hidden. */
  onResend?: () => void
  /** Called when returning from code step to password step. */
  onBackToPassword?: () => void
  /** Number of digits in the code. */
  length?: number
  /** Email shown at the start. Defaults to blank. */
  defaultEmail?: string
  /** Locks the email input (e.g., when linking Discord to a matched existing account). */
  emailReadOnly?: boolean
  /** A logo or mark above the title. */
  logo?: React.ReactNode
  /** Optional contextual notice rendered between description and email input. */
  banner?: React.ReactNode
  /** Optional secondary auth button (e.g. Continue with Discord) shown only on login step. */
  secondaryAction?: React.ReactNode
  /** A line under the form, such as a sign up link. */
  footer?: React.ReactNode
  /** Makes the card a pane of frosted glass. Use it over a page with color behind it. */
  glass?: boolean
  /** Replace any of the words on the card. */
  copy?: Partial<typeof defaultCopy>
  /** External busy/disabled guard (e.g. while Discord OAuth is running). */
  disabled?: boolean
  /** Optional: open directly on the 6-digit MFA code step (e.g. after Discord OAuth for MFA-enabled/staff accounts). */
  startAtCode?: {
    email: string
    codeDescription?: string
  } | null
  className?: string
}

/** Exact dimensions from @renderloop Split Field so nothing jumps when the field divides. */
const FIELD = 56
const RADIUS = 10
const DOT = 8
const PITCH = 13
const PAD = 16
const SWEEP = 85
const GOO = 4

const SUCCESS = "var(--success, var(--chart-2, var(--primary)))"
const mix = (color: string, percent: number) => `color-mix(in oklab, ${color} ${percent}%, transparent)`
const RIM = mix("var(--color-foreground)", 40)
const EASE = [0.22, 1, 0.36, 1] as const
const fade = "linear-gradient(90deg, transparent 4px, black 26px)"

const keyframes = `
@keyframes split-field-caret { 0%, 55% { opacity: 1 } 56%, 100% { opacity: 0 } }
@keyframes split-field-spin { to { transform: rotate(360deg) } }
@keyframes split-field-wave { 0%, 60%, 100% { opacity: 1 } 30% { opacity: 0.3 } }
@keyframes split-field-cue { 0%, 100% { opacity: 0.3 } 50% { opacity: 0.75 } }
`

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const link = `relative rounded-sm transition-[color,opacity] duration-200 before:absolute before:-inset-x-2 before:content-[''] hover:text-foreground disabled:pointer-events-none ${focusRing}`

function Spinner() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      aria-hidden="true"
      style={{ animation: "split-field-spin 0.7s linear infinite" }}
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.75" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  )
}

function Swap({ id, className, children }: { id: string; className?: string; children: React.ReactNode }) {
  const reduced = useReducedMotion() ?? false
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={id}
        className={className}
        initial={{ opacity: 0, y: reduced ? 0 : 5 }}
        animate={{ opacity: 1, y: 0, transition: { duration: reduced ? 0 : 0.2, ease: EASE } }}
        exit={{ opacity: 0, y: reduced ? 0 : -4, transition: { duration: reduced ? 0 : 0.09, ease: "easeIn" } }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  )
}

function Stack({ lines, id, children }: { lines: string[]; id: string; children: React.ReactNode }) {
  return (
    <span className="grid">
      {lines.map((line, i) => (
        <span key={i} aria-hidden="true" className="invisible col-start-1 row-start-1">
          {line}
        </span>
      ))}
      <Swap id={id} className="col-start-1 row-start-1 block">
        {children}
      </Swap>
    </span>
  )
}

export function SplitField({
  onPassword,
  onCode,
  onDone,
  onForgot,
  onResend,
  onBackToPassword,
  length = 6,
  defaultEmail = "",
  emailReadOnly = false,
  logo,
  banner,
  secondaryAction,
  footer,
  glass = false,
  copy: words,
  disabled = false,
  startAtCode = null,
  className = "",
}: SplitFieldProps) {
  const copy = { ...defaultCopy, ...words }
  const n = Math.max(3, Math.min(8, Math.round(length)))
  const reduced = useReducedMotion() ?? false
  const id = React.useId()

  const initialPhase: Phase = startAtCode ? "code" : "idle"
  const [phase, setPhaseState] = React.useState<Phase>(initialPhase)
  const phaseRef = React.useRef<Phase>(initialPhase)
  const inFlightRef = React.useRef(false)
  const now = (): Phase => phaseRef.current
  const setPhase = (next: Phase) => {
    phaseRef.current = next
    setPhaseState(next)
  }

  const [email, setEmail] = React.useState(startAtCode?.email ?? defaultEmail)
  const [password, setPassword] = React.useState("")
  const [showPlainPassword, setShowPlainPassword] = React.useState(false)
  const [code, setCodeState] = React.useState("")
  const codeRef = React.useRef("")
  const setCode = (next: string) => {
    codeRef.current = next
    setCodeState(next)
  }
  const [dynamicCodeDesc, setDynamicCodeDesc] = React.useState<string | null>(startAtCode?.codeDescription ?? null)
  const [peek, setPeek] = React.useState(-1)
  const [message, setMessage] = React.useState("")
  const [focused, setFocused] = React.useState<"password" | "code" | null>(null)
  const [resent, setResent] = React.useState(false)
  const [width, setWidth] = React.useState(328)

  const track = React.useRef<HTMLDivElement>(null)
  const emailInput = React.useRef<HTMLInputElement>(null)
  const passwordInput = React.useRef<HTMLInputElement>(null)
  const codeInput = React.useRef<HTMLInputElement>(null)
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([])
  const peekTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)

  React.useEffect(() => {
    if (defaultEmail) setEmail(defaultEmail)
  }, [defaultEmail])

  const shake = () => {
    if (!reduced && track.current) {
      animate(track.current, { x: [0, -7, 6, -4, 3, 0] }, { duration: 0.34, ease: "easeOut" })
    }
  }
  const later = (ms: number, run: () => void, stay = false) => {
    const timer = setTimeout(run, reduced && !stay ? 0 : ms)
    timers.current.push(timer)
    return timer
  }
  React.useEffect(
    () => () => {
      timers.current.forEach(clearTimeout)
      clearTimeout(peekTimer.current)
    },
    []
  )

  React.useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    const measure = () => setWidth(el.offsetWidth)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const gathering = phase === "gathering"
  const split = phase === "splitting" || phase === "code" || phase === "verifying" || phase === "rejected"
  const closing = phase === "joining" || phase === "returning"
  const accepted = phase === "joining" || phase === "done"
  const step = split || accepted ? "code" : "login"
  const said = gathering || step === "code" ? "code" : "login"
  const busy =
    disabled ||
    phase === "checking" ||
    gathering ||
    phase === "splitting" ||
    phase === "verifying" ||
    closing ||
    phase === "done"
  const error = phase === "denied" || phase === "rejected"

  const gap = width / n < 44 ? 6 : 10
  const boxWidth = Math.floor((width - (n - 1) * gap) / n)
  const inset = Math.floor((width - (n * boxWidth + (n - 1) * gap)) / 2)
  const edge = (j: number) => Math.round((j * width) / n)
  const boxLeft = (j: number) => inset + j * (boxWidth + gap)
  const slot = (j: number) => (edge(j) + edge(j + 1)) / 2 - DOT / 2
  const digitSize = Math.max(16, Math.min(28, Math.round(boxWidth * 0.62)))

  const reach = (j: number) => (edge(j) / Math.max(1, width)) * ((n * SWEEP) / 1000)
  const close = (j: number) => Math.max(0, Math.min(j, n - j) - 1) * 0.055
  const side = (seam: number) =>
    reduced
      ? { duration: 0 }
      : split
        ? { type: "spring" as const, stiffness: 430, damping: 23, mass: 0.8, delay: reach(seam) }
        : phase === "joining"
          ? { type: "spring" as const, stiffness: 360, damping: 30, delay: close(seam) }
          : phase === "returning"
            ? { type: "spring" as const, stiffness: 320, damping: 28 }
            : { duration: 0 }
  const boxMove = (j: number) => ({ left: side(j), right: side(j + 1) })

  const coarse = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches
  const moveFocus = (from: HTMLInputElement | null, to: HTMLInputElement | null) => {
    if (document.activeElement === from || !coarse()) to?.focus({ preventScroll: true })
  }

  const submitPassword = async () => {
    if (disabled || inFlightRef.current || (now() !== "idle" && now() !== "denied")) return
    if (!email.trim() || !password) {
      setMessage(!email.trim() ? copy.missingEmail : copy.missingPassword)
      ;(!email.trim() ? emailInput.current : passwordInput.current)?.focus()
      return
    }
    inFlightRef.current = true
    setMessage("")
    setPeek(-1)
    setShowPlainPassword(false)
    setPhase("checking")

    let normalized: { status: "mfa" | "complete" | "denied"; message?: string; codeDescription?: string }
    try {
      const raw = await onPassword({ email: email.trim(), password })
      normalized = typeof raw === "boolean" ? { status: raw ? "mfa" : "denied" } : raw
    } catch {
      normalized = { status: "denied", message: copy.wrongPassword }
    } finally {
      inFlightRef.current = false
    }

    if (now() !== "checking") return
    if (normalized.status === "denied") {
      setPhase("denied")
      shake()
      setMessage(normalized.message ?? copy.wrongPassword)
      passwordInput.current?.focus({ preventScroll: true })
      return
    }
    if (normalized.status === "complete") {
      setPassword("")
      setPhase("idle")
      onDone?.()
      return
    }

    setDynamicCodeDesc(normalized.codeDescription ?? null)
    setPhase("gathering")
    later(320, () => {
      moveFocus(passwordInput.current, codeInput.current)
      setPhase("splitting")
      setPassword("")
      setCode("")
    })
    later(320 + n * SWEEP + 300, () => {
      setPhase("code")
      if (codeRef.current.length === n) void submitCode(codeRef.current)
    })
  }

  const submitCode = async (digits: string) => {
    if (disabled || inFlightRef.current || now() !== "code") return
    if (digits.length < n) {
      setMessage(copy.incomplete)
      codeInput.current?.focus({ preventScroll: true })
      return
    }
    inFlightRef.current = true
    setMessage("")
    setPhase("verifying")

    let outcome: { ok: boolean; message?: string }
    try {
      const raw = await onCode(digits)
      outcome = typeof raw === "boolean" ? { ok: raw } : raw
    } catch {
      outcome = { ok: false, message: copy.wrongCode }
    } finally {
      inFlightRef.current = false
    }

    if (now() !== "verifying") return
    if (!outcome.ok) {
      setPhase("rejected")
      shake()
      setMessage(outcome.message ?? copy.wrongCode)
      later(
        620,
        () => {
          setCode("")
          setPhase("code")
          codeInput.current?.focus({ preventScroll: true })
        },
        true
      )
      return
    }
    setPhase("joining")
    later(520, () => setPhase("done"))
    later(520 + 400, () => onDone?.(), true)
  }

  const goBack = () => {
    if (now() !== "code") return
    const from = document.activeElement === codeInput.current ? codeInput.current : null
    setMessage("")
    setCode("")
    setDynamicCodeDesc(null)
    setPhase("returning")
    onBackToPassword?.()
    later(480, () => {
      setPhase("idle")
      moveFocus(from, passwordInput.current)
    })
  }

  const chars = Array.from(password)
  const count = chars.length

  const typePassword = (value: string) => {
    const before = count
    if (now() === "denied") {
      setPhase("idle")
    }
    if (now() !== "idle") return
    setMessage("")
    clearTimeout(peekTimer.current)
    const next = Array.from(value).length
    if (!showPlainPassword && next === before + 1) {
      setPeek(next - 1)
      peekTimer.current = setTimeout(() => setPeek(-1), 650)
    } else setPeek(-1)
    setPassword(value)
  }

  const typeCode = (value: string) => {
    if (now() !== "code" && now() !== "splitting") return
    const digits = value.replace(/\D/g, "").slice(0, n)
    setMessage("")
    setCode(digits)
    if (digits.length === n && now() === "code") void submitCode(digits)
  }

  const handleCodePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (now() !== "code" && now() !== "splitting") return
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, n)
    if (!pasted) return
    e.preventDefault()
    setMessage("")
    setCode(pasted)
    if (pasted.length === n && now() === "code") void submitCode(pasted)
  }

  const keepCaretAtEnd = (e: React.SyntheticEvent<HTMLInputElement>) => {
    if (showPlainPassword && e.currentTarget === passwordInput.current) return
    const el = e.currentTarget
    const all = el.selectionStart === 0 && el.selectionEnd === el.value.length
    if (!all && el.selectionStart !== el.value.length) el.setSelectionRange(el.value.length, el.value.length)
  }

  const showPassword = phase === "idle" || phase === "checking" || phase === "denied" || gathering
  const renderDots = showPassword && (!showPlainPassword || gathering)
  const rightPad = showPassword && !gathering ? 44 : PAD
  const overflow = Math.min(0, width - rightPad - (PAD + count * PITCH + 6))
  const spring = { type: "spring" as const, stiffness: 520, damping: 40 }
  const rim = accepted ? SUCCESS : error ? "var(--color-destructive)" : phase === "splitting" ? mix("var(--color-ring)", 85) : RIM
  const well = accepted ? mix(SUCCESS, 20) : mix("var(--color-foreground)", 9)
  const soft = glass ? "text-foreground/80" : "text-muted-foreground"
  const activeCodeDescription = dynamicCodeDesc ?? copy.codeDescription

  const buttonLabel =
    phase === "checking" ? copy.checking : phase === "verifying" ? copy.verifying : accepted ? copy.opening : said === "code" ? copy.verify : copy.submit
  const spinning = phase === "checking" || phase === "verifying" || accepted
  const status =
    phase === "checking"
      ? copy.checking
      : phase === "splitting" || phase === "code"
        ? `${copy.codeTitle}. ${activeCodeDescription}`
        : phase === "verifying"
          ? copy.verifying
          : accepted
            ? copy.verified
            : ""

  return (
    <form
      noValidate
      data-phase={phase}
      onSubmit={(e) => {
        e.preventDefault()
        if (step === "login") void submitPassword()
        else void submitCode(code)
      }}
      style={
        glass
          ? {
              backgroundColor: mix("var(--color-card)", 55),
              backgroundImage: `linear-gradient(140deg, ${mix("var(--color-foreground)", 11)} 0%, transparent 34%, transparent 72%, ${mix("var(--color-foreground)", 4)} 100%)`,
              backdropFilter: "blur(28px) saturate(1.6)",
              WebkitBackdropFilter: "blur(28px) saturate(1.6)",
              borderColor: mix("var(--color-foreground)", 16),
            }
          : undefined
      }
      className={`w-full max-w-sm rounded-3xl border border-border bg-card p-7 text-card-foreground shadow-[inset_0_1px_0_0_color-mix(in_oklab,var(--color-foreground)_20%,transparent),0_2px_6px_0_rgb(0_0_0/0.18),0_36px_80px_-28px_rgb(0_0_0/0.55)] transition-[opacity,transform,filter] duration-300 ease-out selection:bg-primary selection:text-primary-foreground max-[380px]:p-5 ${className}`}
    >
      <style>{keyframes}</style>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {logo && <div className="mb-5">{logo}</div>}

      <h2 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">
        <Stack lines={[copy.title, copy.codeTitle]} id={said}>
          {said === "code" ? copy.codeTitle : copy.title}
        </Stack>
      </h2>
      <p className={`mt-1.5 text-[15px] leading-5 text-pretty ${soft}`}>
        <Stack lines={[copy.description, activeCodeDescription]} id={said + String(accepted)}>
          {accepted ? copy.accepted : said === "code" ? activeCodeDescription : copy.description}
        </Stack>
      </p>

      {banner && said === "login" && <div className="mt-4">{banner}</div>}

      <label htmlFor={`${id}-email`} className="mt-5 block text-sm font-medium">
        {copy.email}
      </label>
      <input
        ref={emailInput}
        id={`${id}-email`}
        type="email"
        name="email"
        autoComplete="username"
        inputMode="email"
        placeholder={copy.emailPlaceholder}
        value={email}
        readOnly={emailReadOnly}
        disabled={said === "code" || busy}
        onChange={(e) => {
          setEmail(e.target.value)
          setMessage("")
        }}
        style={{ height: FIELD, borderColor: said === "code" ? "transparent" : RIM }}
        className="mt-2 block w-full rounded-xl border-[1.5px] bg-foreground/9 px-4 text-[15px] transition-[border-color,background-color,box-shadow,color] duration-300 outline-none placeholder:text-muted-foreground enabled:hover:bg-foreground/12 focus-visible:border-ring! focus-visible:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-ring)_28%,transparent)] disabled:bg-foreground/6 disabled:text-foreground/80"
      />

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2 text-sm">
        <label htmlFor={said === "code" ? `${id}-code` : `${id}-password`} className="col-start-1 row-start-1 font-medium">
          <Swap id={said} className="block">
            {said === "code" ? copy.code : copy.password}
          </Swap>
        </label>

        {/* One field that divides into boxes. The boxes are always there. Close together they flow into one field. */}
        <div ref={track} className="relative col-span-2 row-start-2" style={{ height: FIELD }}>
          <svg aria-hidden="true" className="pointer-events-none absolute size-0">
            <filter id={`${id}-goo`} x="-10%" y="-45%" width="120%" height="190%" colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceAlpha" stdDeviation={GOO} result="soft" />
              <feColorMatrix in="soft" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 22 -10" result="shape" />
              <feMorphology in="shape" operator="erode" radius="1.5" result="inside" />
              <feComposite in="shape" in2="inside" operator="out" result="edge" />
              <feFlood style={{ floodColor: rim, transition: "flood-color 240ms ease-out" }} result="rim-color" />
              <feComposite in="rim-color" in2="edge" operator="in" result="rim" />
              <feFlood style={{ floodColor: well, transition: "flood-color 240ms ease-out" }} result="well-color" />
              <feComposite in="well-color" in2="inside" operator="in" result="well" />
              <feMerge>
                <feMergeNode in="well" />
                <feMergeNode in="rim" />
              </feMerge>
            </filter>
          </svg>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              filter: `url(#${id}-goo)${accepted ? ` drop-shadow(0 0 18px ${mix(SUCCESS, 42)})` : ""}`,
              transition: "filter 300ms ease-out",
            }}
          >
            {Array.from({ length: n }, (_, j) => {
              const lap = RADIUS + 2
              const left = edge(j) - (j > 0 ? lap : 0)
              const right = edge(j + 1) + (j < n - 1 ? lap : 0)
              return (
                <motion.span
                  key={j}
                  className="absolute inset-y-0 bg-foreground"
                  style={{ borderRadius: RADIUS }}
                  initial={false}
                  animate={{ left: split ? boxLeft(j) : left, right: width - (split ? boxLeft(j) + boxWidth : right) }}
                  transition={boxMove(j)}
                />
              )
            })}
          </div>

          {phase === "splitting" && !reduced && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ borderRadius: RADIUS + 2 }}>
              {Array.from({ length: n - 1 }, (_, k) => (
                <motion.span
                  key={k}
                  className="absolute inset-y-0 w-7 mix-blend-plus-lighter"
                  style={{ left: edge(k + 1) - 14, background: `radial-gradient(closest-side, ${mix("var(--color-ring)", 85)}, transparent)` }}
                  initial={{ opacity: 0, scaleY: 0.5 }}
                  animate={{ opacity: [0, 1, 0], scaleY: [0.5, 1.15, 1.15] }}
                  transition={{ duration: 0.42, delay: reach(k + 1), times: [0, 0.25, 1], ease: "easeOut" }}
                />
              ))}
              <motion.span
                className="absolute inset-y-0 left-0 w-[3px] rounded-full bg-ring"
                style={{ boxShadow: `0 0 16px 4px ${mix("var(--color-ring)", 80)}` }}
                initial={{ x: 0, opacity: 0 }}
                animate={{ x: width, opacity: [0, 1, 1, 0] }}
                transition={{ duration: (n * SWEEP) / 1000, ease: "linear", times: [0, 0.08, 0.9, 1] }}
              />
            </div>
          )}

          {accepted && !reduced && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ borderRadius: RADIUS + 2 }}>
              <motion.span
                className="absolute inset-y-0 left-0 w-2/5 mix-blend-plus-lighter"
                style={{ background: `linear-gradient(90deg, transparent, ${mix(SUCCESS, 30)}, transparent)` }}
                initial={{ x: -width * 0.4 }}
                animate={{ x: width }}
                transition={{ duration: 0.75, delay: 0.3, ease: [0.4, 0, 0.2, 1] }}
              />
            </div>
          )}

          {Array.from({ length: n }, (_, j) => {
            const digit = code[j]
            const here = j === Math.min(code.length, n - 1)
            const active = phase === "code" && focused === "code" && here
            const cue = phase === "code" && focused !== "code" && here
            const waiting = split && !digit && !active
            return (
              <motion.div
                key={j}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0"
                initial={false}
                animate={{ left: split ? boxLeft(j) : edge(j), right: width - (split ? boxLeft(j) + boxWidth : edge(j + 1)) }}
                transition={boxMove(j)}
              >
                <span
                  className="absolute inset-0"
                  style={{
                    borderRadius: RADIUS + 2,
                    opacity: active ? 1 : 0,
                    transition: active ? "opacity 160ms ease-out" : "none",
                    boxShadow: `inset 0 0 0 1.5px var(--color-ring), 0 0 0 4px ${mix("var(--color-ring)", 26)}`,
                  }}
                />
                {cue && (
                  <span
                    className="absolute inset-0"
                    style={{
                      borderRadius: RADIUS + 2,
                      boxShadow: `inset 0 0 0 1.5px var(--color-ring)`,
                      opacity: 0.6,
                      animation: reduced ? undefined : "split-field-cue 1.6s ease-in-out infinite",
                    }}
                  />
                )}
                <span
                  className="absolute top-1/2 left-1/2 rounded-full"
                  style={{
                    width: DOT,
                    height: DOT,
                    margin: -DOT / 2,
                    opacity: waiting ? 1 : 0,
                    transform: phase === "splitting" ? "scale(1)" : "scale(0.7)",
                    transition:
                      phase === "splitting" || reduced
                        ? "none"
                        : `background-color 500ms ease-out, transform 500ms ease-out, opacity ${waiting ? "160ms ease-out 160ms" : "0ms"}`,
                    backgroundColor: phase === "splitting" ? "var(--color-foreground)" : mix("var(--color-foreground)", 26),
                  }}
                />
                {active && !digit && (
                  <span
                    className="absolute top-1/2 left-1/2 -mt-3.5 -ml-px h-7 w-0.5 rounded-full bg-ring"
                    style={{ animation: reduced ? undefined : "split-field-caret 1.1s step-end infinite" }}
                  />
                )}
                <AnimatePresence initial={false} custom={accepted}>
                  {digit && split && (
                    <motion.span
                      key={digit + j}
                      custom={accepted}
                      className={`absolute inset-0 grid place-items-center leading-none font-semibold tabular-nums transition-colors duration-200 ${phase === "rejected" ? "text-destructive" : ""}`}
                      style={{ fontSize: digitSize }}
                      variants={{
                        from: { opacity: 0, y: reduced ? 0 : 12, scale: reduced ? 1 : 0.7, filter: reduced ? "blur(0px)" : "blur(4px)" },
                        shown: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
                        gone: (join: boolean) =>
                          join && !reduced
                            ? {
                                x: width / 2 - (boxLeft(j) + boxWidth / 2),
                                opacity: 0,
                                scale: 0.3,
                                filter: "blur(3px)",
                                transition: { duration: 0.3, delay: Math.min(j, n - 1 - j) * 0.03, ease: [0.5, 0, 0.75, 0.3] },
                              }
                            : { opacity: 0, scale: reduced ? 1 : 0.6, transition: { duration: reduced ? 0 : 0.16 } },
                      }}
                      initial="from"
                      animate="shown"
                      exit="gone"
                      transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 26 }}
                    >
                      <span style={phase === "verifying" && !reduced ? { animation: `split-field-wave 0.9s ease-in-out ${j * 0.08}s infinite` } : undefined}>
                        {digit}
                      </span>
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.div>
            )
          })}

          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-[opacity,box-shadow] duration-200"
            style={{
              borderRadius: RADIUS + 2,
              opacity: showPassword && !gathering && (focused === "password" || phase === "denied") ? 1 : 0,
              boxShadow: `inset 0 0 0 1.5px ${phase === "denied" ? "var(--color-destructive)" : "var(--color-ring)"}, 0 0 0 4px ${mix(phase === "denied" ? "var(--color-destructive)" : "var(--color-ring)", 26)}`,
            }}
          />

          {renderDots && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
              style={overflow < 0 && !gathering ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
            >
              {count === 0 && !gathering && (
                <span className="absolute top-1/2 right-12 left-4 -translate-y-1/2 truncate whitespace-nowrap text-[15px] text-muted-foreground">
                  {copy.passwordPlaceholder}
                </span>
              )}
              <div className="absolute inset-y-0 left-0 transition-transform duration-200" style={{ transform: `translateX(${gathering ? 0 : overflow}px)` }}>
                <AnimatePresence initial={false}>
                  {chars.map((letter, i) => {
                    const home = PAD + i * PITCH
                    const extra = gathering && i >= n
                    return (
                      <motion.span
                        key={i}
                        className="absolute top-1/2 left-0"
                        style={{ width: DOT, height: DOT, marginTop: -DOT / 2 }}
                        initial={{ x: home, opacity: 0 }}
                        animate={{ x: gathering && i < n ? slot(i) : home, opacity: extra ? 0 : 1 }}
                        exit={{ opacity: 0, scale: 0.4, transition: { duration: reduced ? 0 : 0.18, delay: reduced ? 0 : Math.min(i, n) * 0.012 } }}
                        transition={reduced ? { duration: 0 } : extra ? { duration: 0.1 } : gathering ? { ...spring, delay: i * 0.024 } : { duration: 0.12 }}
                      >
                        <span
                          className={`absolute inset-0 rounded-full transition-[transform,background-color] duration-150 ${phase === "denied" ? "bg-destructive" : "bg-foreground"}`}
                          style={{ transform: peek === i ? "scale(0)" : "scale(1)" }}
                        />
                        <span
                          className="absolute top-1/2 left-1/2 -translate-1/2 text-[15px] leading-none transition-opacity duration-150"
                          style={{ opacity: peek === i ? 1 : 0 }}
                        >
                          {peek === i ? letter : ""}
                        </span>
                      </motion.span>
                    )
                  })}
                </AnimatePresence>
                {gathering &&
                  Array.from({ length: Math.max(0, n - count) }, (_, k) => {
                    const j = count + k
                    return (
                      <motion.span
                        key={`fill-${j}`}
                        className="absolute top-1/2 left-0 rounded-full bg-foreground"
                        style={{ width: DOT, height: DOT, marginTop: -DOT / 2, x: slot(j) }}
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={reduced ? { duration: 0 } : { ...spring, delay: 0.1 + k * 0.03 }}
                      />
                    )
                  })}
                {focused === "password" && (phase === "idle" || phase === "denied") && (
                  <span
                    className="absolute top-1/2 left-0 -mt-2.5 h-5 w-px bg-foreground"
                    style={{
                      transform: `translateX(${count === 0 ? PAD - 2 : PAD + count * PITCH - 1}px)`,
                      animation: reduced ? undefined : "split-field-caret 1.1s step-end infinite",
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {accepted && (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-base font-semibold"
              style={{ color: SUCCESS }}
              initial={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={reduced ? { duration: 0 } : { duration: 0.26, delay: 0.24, ease: EASE }}
            >
              <svg viewBox="0 0 16 16" className="size-5.5" fill="none">
                <motion.path
                  d="M3.2 8.4l3.1 3.1 6.5-7"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: reduced ? 1 : 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: reduced ? 0 : 0.34, delay: reduced ? 0 : 0.28, ease: [0.3, 0, 0.1, 1] }}
                />
              </svg>
              {copy.verified}
            </motion.div>
          )}

          <input
            ref={passwordInput}
            id={`${id}-password`}
            type={showPlainPassword && !gathering ? "text" : "password"}
            name="password"
            autoComplete="current-password"
            placeholder={showPlainPassword ? copy.passwordPlaceholder : undefined}
            value={password}
            disabled={busy && step === "login"}
            tabIndex={step === "login" ? undefined : -1}
            aria-hidden={step === "login" ? undefined : true}
            aria-invalid={phase === "denied"}
            aria-describedby={message && step === "login" ? `${id}-message` : undefined}
            onChange={(e) => typePassword(e.target.value)}
            onSelect={keepCaretAtEnd}
            onFocus={() => setFocused("password")}
            onBlur={() => setFocused((f) => (f === "password" ? null : f))}
            className={`absolute inset-0 size-full cursor-text rounded-xl bg-transparent pl-4 pr-12 text-[15px] focus-visible:outline-none ${
              showPlainPassword && !gathering
                ? "text-foreground caret-foreground placeholder:text-muted-foreground"
                : "text-transparent caret-transparent selection:bg-transparent selection:text-transparent"
            } ${step === "login" ? "" : "pointer-events-none"}`}
          />

          {showPassword && !gathering && (
            <button
              type="button"
              onClick={() => {
                setShowPlainPassword((prev) => !prev)
                setPeek(-1)
                passwordInput.current?.focus({ preventScroll: true })
              }}
              aria-label={showPlainPassword ? copy.hidePassword : copy.showPassword}
              aria-pressed={showPlainPassword}
              disabled={busy}
              className={`absolute top-1/2 right-2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-foreground/65 transition-colors hover:bg-foreground/12 hover:text-foreground disabled:pointer-events-none disabled:opacity-40 ${focusRing}`}
            >
              {showPlainPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          )}

          <input
            ref={codeInput}
            id={`${id}-code`}
            type="text"
            name="code"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={n}
            value={code}
            tabIndex={split ? undefined : -1}
            aria-hidden={split ? undefined : true}
            aria-invalid={phase === "rejected"}
            aria-describedby={message && step === "code" ? `${id}-message` : undefined}
            onChange={(e) => typeCode(e.target.value)}
            onPaste={handleCodePaste}
            onKeyDown={(e) => {
              if (e.key === "Escape") goBack()
            }}
            onSelect={keepCaretAtEnd}
            onFocus={() => setFocused("code")}
            onBlur={() => setFocused((f) => (f === "code" ? null : f))}
            className={`absolute inset-0 size-full cursor-text bg-transparent text-transparent caret-transparent focus-visible:outline-none selection:bg-transparent selection:text-transparent ${split ? "" : "pointer-events-none"}`}
          />
        </div>

        <div className={`col-start-2 row-start-1 ${soft}`}>
          {said === "code" ? (
            onResend ? (
              <button
                type="button"
                disabled={phase !== "code" || resent}
                onClick={() => {
                  onResend()
                  setResent(true)
                  later(2400, () => setResent(false), true)
                  if (!coarse()) codeInput.current?.focus({ preventScroll: true })
                }}
                style={{ opacity: accepted ? 0 : 1 }}
                className={`${link} before:-top-4 before:-bottom-2`}
              >
                <Swap id={String(resent)} className="block">
                  {resent ? copy.resent : copy.resend}
                </Swap>
              </button>
            ) : null
          ) : (
            onForgot && (
              <button type="button" disabled={busy} onClick={onForgot} className={`${link} before:-top-4 before:-bottom-2`}>
                {copy.forgot}
              </button>
            )
          )}
        </div>
      </div>

      <div id={`${id}-message`} role="alert" aria-live="assertive" className="min-h-7">
        <AnimatePresence initial={false}>
          {message && (
            <motion.p
              key={message}
              className="pt-1.5 text-[13px] leading-5 text-destructive"
              initial={{ opacity: 0, y: reduced ? 0 : -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.12 } }}
              transition={{ duration: reduced ? 0 : 0.2, ease: "easeOut" }}
            >
              {message}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <button
        type="submit"
        disabled={busy || phase === "rejected"}
        style={{ height: FIELD }}
        className={`flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl text-[15px] font-semibold transition-[background-color,color,box-shadow,filter] duration-300 disabled:pointer-events-none ${focusRing} ${
          said === "code"
            ? "bg-foreground/10 text-foreground/85 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-foreground)_10%,transparent)] hover:bg-foreground/15 active:bg-foreground/20"
            : "bg-primary text-primary-foreground shadow-[inset_0_1px_0_0_rgb(255_255_255/0.5),0_8px_24px_-8px_color-mix(in_oklab,var(--color-primary)_60%,transparent)] hover:brightness-95 active:brightness-90"
        }`}
      >
        <Swap id={buttonLabel} className="flex items-center gap-2">
          {spinning && <Spinner />}
          {buttonLabel}
        </Swap>
      </button>

      <AnimatePresence initial={false}>
        {secondaryAction && said === "login" && (
          <motion.div
            key="secondary-action"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="my-4 flex items-center gap-3 text-xs text-foreground/55">
              <span className="h-px flex-1 bg-foreground/15" aria-hidden="true" />
              <span>or</span>
              <span className="h-px flex-1 bg-foreground/15" aria-hidden="true" />
            </div>
            {secondaryAction}
          </motion.div>
        )}
      </AnimatePresence>

      <div className={`mt-5 flex min-h-5 justify-center text-sm ${soft} ${phase === "returning" ? "pointer-events-none" : ""}`}>
        <Swap id={said} className="block">
          {said === "code" ? (
            <button
              type="button"
              disabled={phase !== "code"}
              onClick={goBack}
              style={{ opacity: phase === "code" ? 1 : accepted ? 0 : 0.5 }}
              className={`${link} before:-inset-y-3`}
            >
              {copy.back}
            </button>
          ) : (
            footer
          )}
        </Swap>
      </div>
    </form>
  )
}

export default SplitField
