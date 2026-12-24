import * as React from "react"
import { HypeBiteWordmark } from "../brand"

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"

export const primaryButton = `flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground shadow-[inset_0_1px_0_0_rgb(255_255_255/0.5),0_8px_24px_-8px_color-mix(in_oklab,var(--color-primary)_60%,transparent)] transition-[filter,transform,opacity] duration-200 hover:brightness-95 active:brightness-90 disabled:pointer-events-none disabled:opacity-60 ${focusRing}`

export const secondaryButton = `flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-foreground/15 bg-foreground/8 px-4 text-sm font-medium text-foreground transition-[background-color,border-color,opacity] duration-200 hover:bg-foreground/13 active:bg-foreground/18 disabled:pointer-events-none disabled:opacity-55 ${focusRing}`

export const discordButton = `flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-discord px-4 text-[15px] font-medium text-discord-foreground shadow-[inset_0_1px_0_0_rgb(255_255_255/0.2)] transition-[filter,transform,opacity] duration-200 hover:brightness-110 active:brightness-95 disabled:pointer-events-none disabled:opacity-65 whitespace-nowrap ${focusRing}`

export const inputClass =
  "mt-1.5 block h-12 w-full rounded-xl border-[1.5px] border-foreground/35 bg-foreground/9 px-4 text-[15px] text-foreground transition-[border-color,background-color,box-shadow] duration-200 outline-none placeholder:text-muted-foreground hover:bg-foreground/12 focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-ring)_28%,transparent)] disabled:opacity-60"

const mix = (color: string, percent: number) => `color-mix(in oklab, ${color} ${percent}%, transparent)`

export function GlassCard({
  title,
  description,
  children,
  footer,
  maxWidth = "max-w-sm",
}: {
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  maxWidth?: string
}) {
  return (
    <div
      style={{
        backgroundColor: mix("var(--color-card)", 62),
        backgroundImage: `linear-gradient(140deg, ${mix("var(--color-foreground)", 11)} 0%, transparent 34%, transparent 72%, ${mix("var(--color-foreground)", 4)} 100%)`,
        backdropFilter: "blur(28px) saturate(1.6)",
        WebkitBackdropFilter: "blur(28px) saturate(1.6)",
        borderColor: mix("var(--color-foreground)", 16),
      }}
      className={`w-full ${maxWidth} rounded-3xl border p-7 text-card-foreground shadow-[inset_0_1px_0_0_color-mix(in_oklab,var(--color-foreground)_20%,transparent),0_2px_6px_0_rgb(0_0_0/0.18),0_36px_80px_-28px_rgb(0_0_0/0.55)] max-[380px]:p-5`}
    >
      <div className="mb-5">
        <HypeBiteWordmark />
      </div>
      <h2 className="text-2xl leading-8 font-semibold tracking-[-0.02em]">{title}</h2>
      {description && <p className="mt-1.5 text-[15px] leading-5 text-pretty text-foreground/80">{description}</p>}
      <div className="mt-5">{children}</div>
      {footer && <div className="mt-5 flex justify-center text-sm text-foreground/80">{footer}</div>}
    </div>
  )
}

export function StatusBanner({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning" | "error" | "success"
  children: React.ReactNode
}) {
  const styles =
    tone === "error"
      ? "border-destructive/40 bg-destructive/12 text-destructive"
      : tone === "success"
        ? "border-success/35 bg-success/10 text-success"
        : tone === "warning"
          ? "border-warning/40 bg-warning/10 text-warning"
          : "border-foreground/15 bg-foreground/8 text-foreground/90"

  return <div className={`rounded-xl border px-3.5 py-2.5 text-[13px] leading-5 ${styles}`}>{children}</div>
}
