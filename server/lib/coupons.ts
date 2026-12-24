import type pg from "pg"
import { getPool } from "../db/pool.ts"
import { generateId } from "./security.ts"

export interface CouponRecord {
  id: string
  code: string
  discount_type: "fixed_inr" | "percent"
  discount_value: number
  max_discount_paise: number | null
  min_order_paise: number
  allowed_product_kinds: string[]
  allowed_cycles: string[]
  apply_mode: "first_invoice_only" | "recurring"
  global_limit: number | null
  per_customer_limit: number
  used_count: number
  valid_from: Date | null
  valid_until: Date | null
  active: boolean
}

export function computeCouponDiscountPaise(coupon: Pick<CouponRecord, "discount_type" | "discount_value" | "max_discount_paise">, subtotalPaise: number): number {
  if (subtotalPaise <= 0) return 0
  let raw = 0
  if (coupon.discount_type === "fixed_inr") {
    raw = coupon.discount_value
  } else {
    raw = Math.floor((subtotalPaise * coupon.discount_value) / 100)
  }
  if (coupon.max_discount_paise != null && coupon.max_discount_paise >= 0) {
    raw = Math.min(raw, coupon.max_discount_paise)
  }
  return Math.max(0, Math.min(raw, subtotalPaise))
}

export async function validateCouponForOrder(params: {
  code: string
  userId?: string | null
  productKind: string
  cycle?: string | null
  subtotalPaise: number
  client?: pg.PoolClient
}): Promise<{ ok: true; coupon: CouponRecord; discountPaise: number } | { ok: false; error: string; code: string }> {
  const executor = params.client ?? getPool()
  const cleanCode = params.code.trim().toUpperCase()
  if (!cleanCode) return { ok: false, error: "Enter a coupon code.", code: "INVALID_COUPON" }

  const { rows } = await executor.query<CouponRecord>(
    `SELECT * FROM "coupons" WHERE upper("code") = $1 LIMIT 1 ${params.client ? "FOR UPDATE" : ""}`,
    [cleanCode]
  )
  const c = rows[0]
  if (!c || !c.active) return { ok: false, error: "Coupon code is not valid.", code: "COUPON_NOT_FOUND" }

  const now = Date.now()
  if (c.valid_from && new Date(c.valid_from).getTime() > now) {
    return { ok: false, error: "This coupon is not active yet.", code: "COUPON_NOT_STARTED" }
  }
  if (c.valid_until && new Date(c.valid_until).getTime() < now) {
    return { ok: false, error: "This coupon has expired.", code: "COUPON_EXPIRED" }
  }
  if (params.subtotalPaise < c.min_order_paise) {
    return { ok: false, error: "Order total is below this coupon's minimum amount.", code: "COUPON_MIN_ORDER" }
  }
  if (c.allowed_product_kinds.length > 0 && !c.allowed_product_kinds.includes(params.productKind)) {
    return { ok: false, error: "Coupon does not apply to this product.", code: "COUPON_PRODUCT_RESTRICTED" }
  }
  if (c.allowed_cycles.length > 0 && (!params.cycle || !c.allowed_cycles.includes(params.cycle))) {
    return { ok: false, error: "Coupon does not apply to this billing cycle.", code: "COUPON_CYCLE_RESTRICTED" }
  }

  // Reclaim expired reservations before checking limits
  await executor.query(
    `UPDATE "coupon_redemptions" SET "status" = 'released'
     WHERE "coupon_id" = $1 AND "status" = 'reserved' AND "expires_at" < now()`,
    [c.id]
  )

  const { rows: globalRows } = await executor.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM "coupon_redemptions" WHERE "coupon_id" = $1 AND "status" IN ('reserved', 'consumed')`,
    [c.id]
  )
  if (c.global_limit != null && Number(globalRows[0]?.cnt ?? 0) >= c.global_limit) {
    return { ok: false, error: "This coupon has reached its usage limit.", code: "COUPON_LIMIT_REACHED" }
  }

  if (params.userId) {
    const { rows: userRows } = await executor.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM "coupon_redemptions"
       WHERE "coupon_id" = $1 AND "user_id" = $2 AND "status" IN ('reserved', 'consumed')`,
      [c.id, params.userId]
    )
    if (Number(userRows[0]?.cnt ?? 0) >= c.per_customer_limit) {
      return { ok: false, error: "You have already used this coupon the maximum number of times.", code: "COUPON_CUSTOMER_LIMIT" }
    }
  }

  const discountPaise = computeCouponDiscountPaise(c, params.subtotalPaise)
  return { ok: true, coupon: c, discountPaise }
}

export async function reserveCouponAtomically(
  client: pg.PoolClient,
  params: { couponId: string; userId: string; invoiceId: string; discountPaise: number }
): Promise<string> {
  const id = generateId()
  await client.query(
    `INSERT INTO "coupon_redemptions" ("id", "coupon_id", "user_id", "invoice_id", "status", "discount_paise", "expires_at")
     VALUES ($1,$2,$3,$4,'reserved',$5,now() + interval '15 minutes')`,
    [id, params.couponId, params.userId, params.invoiceId, params.discountPaise]
  )
  await client.query(`UPDATE "coupons" SET "used_count" = "used_count" + 1, "updated_at" = now() WHERE "id" = $1`, [
    params.couponId,
  ])
  return id
}
