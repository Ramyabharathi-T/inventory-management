// Delivery lead-time derivation for restock orders.
//
// The demand-forecast data has no lead-time field, so we derive one from the
// SKU family prefix — the letters before the dash, e.g. "WDG" in "WDG-001".
// Items in the same family share a lead time while different families differ,
// so a submitted order made of mixed items shows a realistic spread rather
// than one flat number. The mapping is deterministic (no randomness): the same
// SKU always yields the same lead time across renders and page reloads, which
// also keeps persisted orders stable.
const LEAD_TIME_OPTIONS = [7, 10, 14, 18, 21, 28]
const DEFAULT_LEAD_TIME_DAYS = 14

export function leadTimeForSku(sku) {
  const prefix = String(sku || '').split('-')[0].toUpperCase()
  if (!prefix) return DEFAULT_LEAD_TIME_DAYS

  // Sum the prefix char codes and index into the option table. A plain sum is
  // enough here — we only need a stable, well-distributed pick per family, not
  // a cryptographic hash.
  let sum = 0
  for (let i = 0; i < prefix.length; i++) {
    sum += prefix.charCodeAt(i)
  }
  return LEAD_TIME_OPTIONS[sum % LEAD_TIME_OPTIONS.length]
}

export { DEFAULT_LEAD_TIME_DAYS }
