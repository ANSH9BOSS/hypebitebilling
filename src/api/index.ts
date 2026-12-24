/**
 * Storefront Adapter Entry Point
 * Production builds ALWAYS use the real HypeBite HTTP API (never preview mocks).
 * Preview adapter is opt-in only in development via VITE_API_MODE=preview.
 */

import { httpAdapter } from "./http-adapter"
import { previewAdapter } from "./preview-adapter"
import type { StorefrontApiAdapter } from "./types"

export const isApiMode = import.meta.env.PROD || import.meta.env.VITE_API_MODE !== "preview"
export const storefrontApi: StorefrontApiAdapter = isApiMode ? httpAdapter : previewAdapter

export * from "./types"
