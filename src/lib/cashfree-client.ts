declare global {
  interface Window {
    Cashfree?: (opts: { mode: "sandbox" | "production" }) => {
      checkout: (opts: { paymentSessionId: string; redirectTarget?: "_self" | "_blank" | "_modal" }) => Promise<unknown>
    }
  }
}

let sdkPromise: Promise<void> | null = null

export function loadCashfreeSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required"))
  if (window.Cashfree) return Promise.resolve()
  if (sdkPromise) return sdkPromise

  sdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://sdk.cashfree.com/js/v3/cashfree.js"]')
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true })
      existing.addEventListener("error", () => reject(new Error("Could not load Cashfree Checkout SDK.")), { once: true })
      return
    }
    const script = document.createElement("script")
    script.src = "https://sdk.cashfree.com/js/v3/cashfree.js"
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      sdkPromise = null
      reject(new Error("Could not load Cashfree Checkout SDK."))
    }
    document.head.appendChild(script)
  })

  return sdkPromise
}

export async function openCashfreeCheckout(params: {
  paymentSessionId: string
  environment: "sandbox" | "production"
}): Promise<void> {
  await loadCashfreeSdk()
  if (!window.Cashfree) {
    throw new Error("Cashfree Checkout is unavailable right now.")
  }
  const cashfree = window.Cashfree({ mode: params.environment })
  await cashfree.checkout({
    paymentSessionId: params.paymentSessionId,
    redirectTarget: "_self",
  })
}
