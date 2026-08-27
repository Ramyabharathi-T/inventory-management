<template>
  <div class="restocking">
    <div class="page-header">
      <h2>{{ t('restocking.title') }}</h2>
      <p>{{ t('restocking.description') }}</p>
    </div>

    <div v-if="loading" class="loading">{{ t('common.loading') }}</div>
    <div v-else-if="error" class="error">{{ error }}</div>
    <div v-else-if="restockRows.length === 0" class="loading">{{ t('restocking.noItems') }}</div>
    <div v-else>
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">{{ t('restocking.availableBudget') }}</h3>
        </div>
        <div class="budget-panel">
          <div class="budget-amount">{{ formatCurrency(budget) }}</div>
          <input
            type="range"
            class="budget-slider"
            v-model.number="budget"
            :min="0"
            :max="maxBudget"
            :step="budgetStep"
          />
          <p class="budget-hint">{{ t('restocking.budgetHint') }}</p>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card info">
          <div class="stat-label">{{ t('restocking.selectedItems') }}</div>
          <div class="stat-value">{{ selectedRows.length }}</div>
        </div>
        <div class="stat-card success">
          <div class="stat-label">{{ t('restocking.estimatedCost') }}</div>
          <div class="stat-value">{{ formatCurrency(selectedTotal) }}</div>
        </div>
        <div :class="['stat-card', budgetRemaining < 0 ? 'danger' : 'success']">
          <div class="stat-label">{{ t('restocking.budgetRemaining') }}</div>
          <div class="stat-value">
            <span v-if="budgetRemaining < 0">{{ t('restocking.overBudget') }}</span>
            <span v-else>{{ formatCurrency(budgetRemaining) }}</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">{{ t('restocking.recommendations') }}</h3>
          <button
            class="place-order-btn"
            :disabled="!canPlaceOrder"
            @click="placeOrder"
          >
            {{ t('restocking.placeOrder') }}
          </button>
        </div>

        <div v-if="orderPlacedMessage" class="success-message">{{ orderPlacedMessage }}</div>

        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>{{ t('restocking.include') }}</th>
                <th>{{ t('restocking.table.sku') }}</th>
                <th>{{ t('restocking.table.itemName') }}</th>
                <th>{{ t('restocking.table.currentDemand') }}</th>
                <th>{{ t('restocking.table.forecastedDemand') }}</th>
                <th>{{ t('restocking.table.unitCost') }}</th>
                <th>{{ t('restocking.table.quantity') }}</th>
                <th>{{ t('restocking.table.lineCost') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in restockRows" :key="row.sku">
                <td>
                  <input type="checkbox" v-model="row.selected" />
                </td>
                <td><strong>{{ row.sku }}</strong></td>
                <td>
                  {{ translateProductName(row.name) }}
                  <span v-if="row.autoRecommended" class="badge info recommended-badge">
                    {{ t('restocking.recommendedBadge') }}
                  </span>
                </td>
                <td>{{ row.current }}</td>
                <td><strong>{{ row.forecasted }}</strong></td>
                <td>{{ formatCurrency(row.unitCost) }}</td>
                <td>
                  <input
                    type="number"
                    min="0"
                    class="qty-input"
                    v-model.number="row.quantity"
                  />
                </td>
                <td>{{ formatCurrency(row.quantity * row.unitCost) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, onMounted, watch } from 'vue'
import { api } from '../api'
import { useI18n } from '../composables/useI18n'
import { useSubmittedOrders } from '../composables/useSubmittedOrders'
import { formatCurrency as formatCurrencyUtil } from '../utils/currency'

// Most demand-forecast SKUs are not present in the inventory catalog (only
// PSU-501 overlaps in the mock data), so a real unit cost can't be looked up
// for the majority of rows. A fixed fallback keeps pricing/budget math well
// defined for every row instead of leaving costs undefined or zero.
const DEFAULT_UNIT_COST = 50

export default {
  name: 'Restocking',
  setup() {
    const { t, currentCurrency, translateProductName } = useI18n()
    const { addSubmittedOrder } = useSubmittedOrders()

    const formatCurrency = (value) => formatCurrencyUtil(value, currentCurrency.value)

    const loading = ref(true)
    const error = ref(null)
    const restockRows = ref([])
    const budget = ref(0)
    const orderPlacedMessage = ref('')

    const loadData = async () => {
      try {
        loading.value = true
        error.value = null

        const [forecasts, inventory] = await Promise.all([
          api.getDemandForecasts(),
          api.getInventory()
        ])

        const inventoryBySku = new Map(inventory.map(item => [item.sku, item]))

        const rows = forecasts
          .slice()
          .sort((a, b) => b.forecasted_demand - a.forecasted_demand)
          .map(forecast => {
            const matchedItem = inventoryBySku.get(forecast.item_sku)
            const unitCost = matchedItem ? matchedItem.unit_cost : DEFAULT_UNIT_COST

            return {
              sku: forecast.item_sku,
              name: forecast.item_name,
              current: forecast.current_demand,
              forecasted: forecast.forecasted_demand,
              trend: forecast.trend,
              unitCost,
              quantity: Math.max(0, forecast.forecasted_demand - forecast.current_demand),
              selected: false,
              autoRecommended: false
            }
          })

        restockRows.value = rows

        // Seed the budget at roughly half of what it would cost to restock
        // every recommended row, then run the greedy recommender once.
        const totalCost = rows.reduce((sum, row) => sum + row.quantity * row.unitCost, 0)
        budget.value = Math.round((totalCost || 1000) / 2)
        recommend()
      } catch (err) {
        error.value = 'Failed to load restocking data: ' + err.message
      } finally {
        loading.value = false
      }
    }

    // Upper bound for the slider: the cost of restocking every row at its
    // default quantity, rounded up to the nearest hundred. Falls back to a
    // sensible floor so the slider still has meaningful range when totals
    // are zero (e.g. all forecasted demand already covered by current demand).
    const maxBudget = computed(() => {
      const total = restockRows.value.reduce((sum, row) => sum + row.quantity * row.unitCost, 0)
      return Math.max(1000, Math.ceil(total / 100) * 100)
    })

    const budgetStep = computed(() => {
      return Math.max(1, Math.round(maxBudget.value / 100))
    })

    // Greedy recommendation: rows are already sorted by forecasted demand
    // descending, so we walk them in that priority order and keep adding
    // items to the "selected" set while the running cost still fits inside
    // the budget. Once a row would push the total over budget, it (and every
    // row after it, since they are lower priority) is left unselected. Users
    // can still manually toggle "include" or edit quantity afterwards.
    const recommend = () => {
      let runningTotal = 0
      restockRows.value.forEach(row => {
        const lineCost = row.quantity * row.unitCost
        const wouldFit = runningTotal + lineCost <= budget.value
        row.selected = wouldFit
        row.autoRecommended = wouldFit
        if (wouldFit) {
          runningTotal += lineCost
        }
      })
    }

    watch(budget, recommend)

    const selectedRows = computed(() => restockRows.value.filter(row => row.selected))

    const selectedTotal = computed(() => {
      return selectedRows.value.reduce((sum, row) => sum + row.quantity * row.unitCost, 0)
    })

    const budgetRemaining = computed(() => budget.value - selectedTotal.value)

    const canPlaceOrder = computed(() => {
      return selectedRows.value.length > 0 && selectedTotal.value <= budget.value
    })

    const placeOrder = () => {
      if (!canPlaceOrder.value) return

      const items = selectedRows.value.map(row => ({
        sku: row.sku,
        name: row.name,
        quantity: row.quantity,
        unit_price: row.unitCost
      }))

      addSubmittedOrder({ items, totalValue: selectedTotal.value })

      orderPlacedMessage.value = t('restocking.orderPlaced')
      setTimeout(() => {
        orderPlacedMessage.value = ''
      }, 4000)

      // Re-run the recommender so the row selection reflects the (unchanged)
      // budget again, giving the user a clean slate for another order.
      recommend()
    }

    onMounted(loadData)

    return {
      t,
      loading,
      error,
      restockRows,
      budget,
      maxBudget,
      budgetStep,
      selectedRows,
      selectedTotal,
      budgetRemaining,
      canPlaceOrder,
      orderPlacedMessage,
      formatCurrency,
      translateProductName,
      placeOrder
    }
  }
}
</script>

<style scoped>
.budget-panel {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.budget-amount {
  font-size: 2rem;
  font-weight: 700;
  color: #0f172a;
  letter-spacing: -0.025em;
}

.budget-slider {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: #e2e8f0;
  appearance: none;
  outline: none;
  cursor: pointer;
}

.budget-slider::-webkit-slider-thumb {
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #2563eb;
  border: 2px solid #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  cursor: pointer;
}

.budget-slider::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #2563eb;
  border: 2px solid #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  cursor: pointer;
}

.budget-slider::-moz-range-track {
  height: 6px;
  border-radius: 999px;
  background: #e2e8f0;
}

.budget-hint {
  font-size: 0.813rem;
  color: #64748b;
}

.place-order-btn {
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 6px;
  padding: 0.5rem 1.25rem;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s ease;
}

.place-order-btn:hover:not(:disabled) {
  background: #1d4ed8;
}

.place-order-btn:disabled {
  background: #cbd5e1;
  cursor: not-allowed;
}

.success-message {
  background: #d1fae5;
  color: #065f46;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  font-size: 0.875rem;
  font-weight: 500;
  margin-bottom: 1rem;
}

.recommended-badge {
  margin-left: 0.5rem;
  vertical-align: middle;
}

.qty-input {
  width: 80px;
  padding: 0.375rem 0.5rem;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  font-size: 0.875rem;
  color: #334155;
}

.qty-input:focus {
  outline: none;
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
}
</style>
