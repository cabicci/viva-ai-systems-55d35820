// 1345 — synthetic catalog only. The caller supplies a trusted snapshot and server time.
import type { Catalog, Context, Coupon, Item, Line, PriceResult, Rule, Selection } from './1333-contract.ts'

const full = 10_000

function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/[\s\0]/u.test(value)
}

function positive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

function available(item: Item, ctx: Context): boolean {
  return item.enabled === true && key(item.productId) &&
    item.market === ctx.market && item.currency === ctx.currency &&
    positive(item.amountMinor) && positive(item.revision) && positive(item.rightsRevision) &&
    ((item.kind === 'track' && (item.term === 'month' || item.term === 'year')) ||
     (item.kind === 'course' && item.term === 'permanent') ||
     (item.kind === 'assistant' && item.term === 'month'))
}

function validRule(rule: Rule): boolean {
  return key(rule.id) && positive(rule.revision) && positive(rule.bps) && rule.bps <= full &&
    Array.isArray(rule.eligibleIds) && rule.eligibleIds.every(key) &&
    new Set(rule.eligibleIds).size === rule.eligibleIds.length
}

function snapshot<T extends Rule>(rule: T): T {
  return { ...rule, eligibleIds: [...rule.eligibleIds].sort() }
}

// Round the discount once (half up), then apportion its integer units by largest
// remainder. Index ties use the stable item-id order, never the buyer's input order.
function distribute(weights: number[], subtotal: number, bps: number) {
  const base = BigInt(subtotal)
  const target = (base * BigInt(bps) + 5_000n) / 10_000n
  const shares = weights.map((weight, index) => {
    const numerator = BigInt(weight) * target
    return { index, units: Number(numerator / base), remainder: numerator % base }
  })
  const units = shares.map(row => row.units)
  const extra = Number(target) - units.reduce((sum, value) => sum + value, 0)
  shares.sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)
  for (const row of shares.slice(0, extra)) units[row.index] = row.units + 1
  return { total: Number(target), units }
}

// Only the fixture server calls this with the beneficiary map checked under its locks.
type FamilyLine = Line & { beneficiaryId: string }
type FamilyPrice = Exclude<PriceResult, { ok: true }> |
  (Omit<Extract<PriceResult, { ok: true }>, 'lines'> & { lines: FamilyLine[] })

export function priceSelection(
  catalog: Catalog, selection: Selection, context: Context, targets: Readonly<Record<string, string>>
): FamilyPrice {
  if (!context || !key(context.person) || !Number.isSafeInteger(context.nowMs) ||
      !((context.market === 'EG' && context.currency === 'EGP') ||
        (context.market === 'INTL' && context.currency === 'USD'))) {
    return { ok: false, reason: 'invalid_context' }
  }
  if (!selection || !Array.isArray(selection.ids) || !selection.ids.length ||
      Object.keys(selection).some(field => field !== 'ids' && field !== 'code') ||
      (selection.code !== undefined && !key(selection.code))) {
    return { ok: false, reason: 'invalid_selection' }
  }
  const ids = [...selection.ids]
  if (!ids.every(key) || new Set(ids).size !== ids.length) {
    return { ok: false, reason: 'invalid_selection' }
  }
  if (!catalog || !Array.isArray(catalog.items) || !Array.isArray(catalog.bundles) ||
      !Array.isArray(catalog.coupons)) return { ok: false, reason: 'invalid_catalog' }

  if (!targets || typeof targets !== 'object' || Array.isArray(targets) ||
      Object.keys(targets).length !== ids.length ||
      ids.some(id => !Object.hasOwn(targets, id) || !key(targets[id]))) {
    return { ok: false, reason: 'invalid_beneficiary' }
  }
  const items: Item[] = []
  const products = new Set<string>()
  let originalMinor = 0
  for (const id of ids.sort()) {
    const matches = catalog.items.filter(item => item?.id === id)
    const item = matches[0]
    if (matches.length !== 1 || !item || !available(item, context)) {
      return { ok: false, reason: 'unavailable_item' }
    }
    const entitlement = JSON.stringify([targets[id], item.productId])
    if (products.has(entitlement)) return { ok: false, reason: 'duplicate_product' }
    const first = items[0]
    if (first && (first.kind !== item.kind || first.term !== item.term || item.kind === 'assistant')) {
      return { ok: false, reason: 'incompatible_items' }
    }
    originalMinor += item.amountMinor
    if (!positive(originalMinor)) return { ok: false, reason: 'invalid_total' }
    products.add(entitlement)
    items.push(item)
  }

  const covers = (rule: Rule) => ids.every(id => rule.eligibleIds.includes(id))
  let bundle: Rule | null = null
  // In these fixtures a sibling's second seat on one track does not constitute two tracks.
  if (new Set(items.map(item => item.productId)).size >= 2) {
    for (const rule of catalog.bundles) {
      if (!rule || !Array.isArray(rule.eligibleIds)) return { ok: false, reason: 'invalid_bundle' }
      if (!covers(rule)) continue
      if (!validRule(rule) || rule.bps === full ||
          catalog.bundles.some(other => other !== rule && other?.id === rule.id)) {
        return { ok: false, reason: 'invalid_bundle' }
      }
      if (bundle) return { ok: false, reason: 'ambiguous_bundle' }
      bundle = snapshot(rule)
    }
  }

  let coupon: Coupon | null = null
  if (selection.code !== undefined) {
    const matches = catalog.coupons.filter(value => value?.code === selection.code)
    const match = matches[0]
    if (matches.length !== 1 || !match || !validRule(match) || !covers(match) ||
        catalog.coupons.some(other => other !== match && other?.id === match.id) ||
        (match.person !== null && match.person !== context.person) ||
        !Number.isSafeInteger(match.startsAtMs) || !Number.isSafeInteger(match.endsAtMs) ||
        context.nowMs < match.startsAtMs || context.nowMs >= match.endsAtMs) {
      return { ok: false, reason: 'invalid_coupon' }
    }
    coupon = snapshot(match)
  }

  const grouped = distribute(items.map(i => i.amountMinor), originalMinor, bundle?.bps ?? 0)
  const subtotal = originalMinor - grouped.total
  if (subtotal === 0) return { ok: false, reason: 'invalid_total' }
  const balances = items.map((item, i) => item.amountMinor - grouped.units[i]!)
  const applied = distribute(balances, subtotal, coupon?.bps ?? 0)
  const totalMinor = subtotal - applied.total
  if (totalMinor === 0 && coupon?.bps !== full) return { ok: false, reason: 'invalid_total' }

  const lines: FamilyLine[] = items.map((item, i) => ({
    ...item, beneficiaryId: targets[item.id]!,
    originalMinor: item.amountMinor,
    bundleDiscountMinor: grouped.units[i]!,
    couponDiscountMinor: applied.units[i]!,
    renewalMinor: item.term === "permanent" ? null : balances[i]!,
    finalMinor: balances[i]! - applied.units[i]!,
  }))
  return {
    ok: true, lines, originalMinor, bundleDiscountMinor: grouped.total,
    couponDiscountMinor: applied.total, totalMinor, bundle, coupon,
  }
}
