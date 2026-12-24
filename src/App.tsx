/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * HypeBite Hosting — Login Page
 * Uses Split Field by @renderloop (https://21st.dev/@renderloop/components/split-field).
 */

import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react"
import * as React from "react"
import { DiscordIcon, HypeBiteWordmark } from "./components/brand"
import { DashboardPreview } from "./components/dashboard-preview"
import { SplitField } from "./components/ui/split-field"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
const discordButton = `flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-discord px-4 text-[15px] font-medium text-discord-foreground shadow-[inset_0_1px_0_0_rgb(255_255_255/0.2)] transition-[filter,transform,opacity] duration-200 hover:brightness-110 active:brightness-95 disabled:pointer-events-none disabled:opacity-65 whitespace-nowrap ${focusRing}`

export default function App() {
  const reduced = useReducedMotion()
  const [signedIn, setSignedIn] = React.useState(false)
  const [round, setRound] = React.useState(0)
  const [shown, setShown] = React.useState(true)
  const [notice, setNotice] = React.useState("")
  const noticeTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)

  const say = (text: string) => {
    setNotice(text)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(""), 2600)
  }

  React.useEffect(() => () => clearTimeout(noticeTimer.current), [])

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-dvh min-h-[680px] w-full overflow-hidden bg-background">
        {/* Blurred hosting backdrop behind the frosted-glass login card */}
        <motion.div
          inert={!signedIn}
          className={`h-full ${signedIn ? "overflow-y-auto" : "overflow-hidden"}`}
          initial={false}
          animate={{
            filter: signedIn
              ? "brightness(1) saturate(1) blur(0px)"
              : "brightness(0.78) saturate(1.2) blur(10px)",
          }}
          transition={{
            duration: reduced ? 0 : 0.6,
            delay: reduced || !signedIn ? 0 : 0.1,
            ease: [0.22, 1, 0.36, 1],
          }}
        >
          <DashboardPreview
            locked={!signedIn}
            onSignOut={() => {
              setShown(false)
              setRound((r) => r + 1)
              setSignedIn(false)
              requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
            }}
          />
        </motion.div>

        {/* Subtle top toast for links without separate pages */}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-4 z-30 flex justify-center px-4"
        >
          <AnimatePresence>
            {notice && (
              <motion.p
                key={notice}
                className="rounded-full border border-border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-[0_12px_32px_-12px_rgb(0_0_0/0.6)]"
                initial={{ opacity: 0, y: reduced ? 0 : -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduced ? 0 : -6 }}
                transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                {notice}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {/* Centered Frosted-Glass Login Card (no opacity on parent so backdrop-filter works cleanly) */}
        <div
          inert={signedIn}
          className={`fixed inset-0 z-20 flex items-center justify-center px-4 pb-16 ${
            signedIn ? "pointer-events-none" : ""
          }`}
        >
          <SplitField
            key={round}
            glass
            length={6}
            className={signedIn || !shown ? "scale-[0.98] opacity-0 blur-[6px]" : ""}
            logo={<HypeBiteWordmark />}
            copy={{
              title: "Sign in to HypeBite",
              description: "All your servers in one console.",
              codeDescription: "Enter the 6-digit code from your authenticator app.",
              wrongPassword: "Invalid email or password. Try again.",
            }}
            onPassword={async ({ password }) => {
              await wait(160)
              return password === "wrong"
                ? { status: "denied", message: "Invalid email or password. Try again." }
                : { status: "mfa" }
            }}
            onCode={async (code) => {
              await wait(300)
              return !/^0+$/.test(code)
            }}
            onForgot={() => say("Reset link sent. Check your email.")}
            onResend={() => say("A new verification code was sent.")}
            onDone={() => setSignedIn(true)}
            secondaryAction={
              <button
                type="button"
                onClick={() => say("Discord sign-in connects here.")}
                className={discordButton}
              >
                <DiscordIcon />
                Continue with Discord
              </button>
            }
            footer={
              <span>
                New here?{" "}
                <button
                  type="button"
                  onClick={() => say("Create account connects here.")}
                  className={`relative rounded-sm font-medium text-foreground underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3.5 before:content-[''] hover:underline ${focusRing}`}
                >
                  Create an account
                </button>
              </span>
            }
          />
        </div>
      </div>
    </MotionConfig>
  )
}
