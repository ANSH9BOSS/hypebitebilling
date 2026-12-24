/**
 * Storefront Adapter Entry Point
 * Switches between the real HypeBite HTTP API and the isolated preview adapter.
 */

import { httpAdapter } from "./http-adapter"
import { previewAdapter } from "./preview-adapter"
import type { StorefrontApiAdapter } from "./types"

export const isApiMode = import.meta.env.VITE_API_MODE === "api"
export const storefrontApi: StorefrontApiAdapter = isApiMode ? httpAdapter : previewAdapter

export * from "./types"
