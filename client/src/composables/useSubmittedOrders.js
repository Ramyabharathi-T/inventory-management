import { ref } from 'vue'
import { leadTimeForSku, DEFAULT_LEAD_TIME_DAYS } from '../utils/leadTime'

// Shared store for restock orders submitted from the Restocking tab.
// Declared at module scope so every view (Restocking, Orders) shares one
// instance, matching the singleton composable pattern used by useFilters.js.
//
// Orders are persisted to localStorage so they survive a page refresh. There
// is no backend write endpoint in this mock-data demo, so the browser is the
// only durable store available.
const STORAGE_KEY = 'restocking.submittedOrders'

// Load any previously-persisted orders. Wrapped in try/catch because
// localStorage can be unavailable (private mode, quota, disabled) or hold
// malformed JSON — in every failure case we fall back to an empty list rather
// than breaking the app.
function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch (err) {
    console.warn('Failed to load submitted orders from localStorage:', err)
    return []
  }
}

function persist(orders) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(orders))
  } catch (err) {
    console.warn('Failed to persist submitted orders to localStorage:', err)
  }
}

const submittedOrders = ref(loadPersisted())

export function useSubmittedOrders() {
  const addSubmittedOrder = ({ items, totalValue }) => {
    const now = new Date()

    // Each line item gets a lead time derived from its SKU family. The order
    // as a whole is only fully delivered once its slowest item arrives, so the
    // order-level lead time / expected delivery use the maximum across items.
    const itemsWithLeadTime = items.map(item => ({
      ...item,
      lead_time_days: leadTimeForSku(item.sku)
    }))

    const orderLeadTime = itemsWithLeadTime.length
      ? Math.max(...itemsWithLeadTime.map(item => item.lead_time_days))
      : DEFAULT_LEAD_TIME_DAYS

    const expectedDelivery = new Date(now)
    expectedDelivery.setDate(expectedDelivery.getDate() + orderLeadTime)

    // Sequence numbers start at 9001 so restock orders never collide with the
    // seeded ORD-2025-00xx order numbers coming from orders.json. Base it on
    // the highest existing restock sequence (not just the count) so numbers
    // stay unique even after orders are persisted and reloaded.
    const existingSequences = submittedOrders.value
      .map(o => Number(String(o.order_number).replace('ORD-2025-', '')))
      .filter(n => Number.isFinite(n) && n >= 9001)
    const sequence = existingSequences.length ? Math.max(...existingSequences) + 1 : 9001

    const order = {
      id: `restock-${sequence}`,
      order_number: `ORD-2025-${sequence}`,
      customer: 'Internal Restock',
      items: itemsWithLeadTime,
      status: 'Processing',
      order_date: now.toISOString(),
      expected_delivery: expectedDelivery.toISOString(),
      total_value: totalValue,
      lead_time_days: orderLeadTime
    }

    submittedOrders.value.push(order)
    persist(submittedOrders.value)
    return order
  }

  const clearSubmittedOrders = () => {
    submittedOrders.value = []
    persist(submittedOrders.value)
  }

  return {
    submittedOrders,
    addSubmittedOrder,
    clearSubmittedOrders,
    DEFAULT_LEAD_TIME_DAYS
  }
}
