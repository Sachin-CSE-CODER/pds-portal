// =====================================================================
// PASS Algorithm (Priority-Aware Slot Scheduling) — Part 1 Add-On
//
// Priority Weight:
//   omega_i = 1 + 2 * p_i + h_i
//     p_i = 1 for Senior Citizen / Differently Abled, else 0
//     h_i = 1 if previously missed, else 0
//
// Expected Service Time:
//   s_hat_i = 1.5 + 0.4 * (cart items) minutes
//
// Stage 1 — Hungarian (Kuhn-Munkres) Minimum-Cost Assignment:
//   Across preferred 15-minute intervals (C_w = 5 places/interval)
//   Cost(i, w, m) = r'_iw + lambda * (m - 1) / C_w
//     r'_iw = 0 (1st choice), 10 (2nd choice), 20 (3rd choice)
//     lambda = 4 (load-spreading factor)
//   Unallocated penalty = M * omega_i, M = 10000
//
// Stage 2 — Smith's Rule / SPT Staggered Arrival:
//   Inside each 15-min interval starting at T_w (D_w = 15 min):
//   Sort by (not priority p_i, ascending s_hat_i)
//   t_i = T_w + D_w * (sum_{j<i} s_hat_j / sum_{all j} s_hat_j)
//   (guarded against division by zero)
// =====================================================================

const {
  INTERVALS,
  INTERVAL_DURATION_MIN,
  PLACES_PER_INTERVAL,
  getIntervalById,
  formatMinutesToTime,
  formatMinutesToTimeExact
} = require('./timeUtils');

const PASS_LAMBDA = 4;
const PASS_UNALLOCATED_M = 10000;
const FORBIDDEN_EDGE_COST = 1e9;

function computePriorityWeight(priorityFlag, missedFlag) {
  const p = priorityFlag ? 1 : 0;
  const h = missedFlag ? 1 : 0;
  return 1 + 2 * p + h;
}

function computeExpectedServiceTime(cartItemCount) {
  const count = Math.max(0, Number(cartItemCount) || 0);
  return Number((1.5 + 0.4 * count).toFixed(2));
}

function preferenceCost(rankIdx) {
  if (rankIdx === 0) return 0;
  if (rankIdx === 1) return 10;
  if (rankIdx === 2) return 20;
  return FORBIDDEN_EDGE_COST;
}

/**
 * Exact O(n^2 * m) Kuhn-Munkres (Hungarian) minimum-cost assignment for n <= m.
 */
function hungarianMinCost(costMatrix) {
  const n = costMatrix.length;
  if (n === 0) return { assignment: [], totalCost: 0 };
  const m = costMatrix[0].length;
  const INF = 1e15;

  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1);
  const way = new Int32Array(m + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1);
    minv.fill(INF);
    const used = new Uint8Array(m + 1);

    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;

      for (let j = 1; j <= m; j++) {
        if (!used[j]) {
          const cur = costMatrix[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }

      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }

  const assignment = new Int32Array(n);
  assignment.fill(-1);
  for (let j = 1; j <= m; j++) {
    if (p[j] > 0) {
      assignment[p[j] - 1] = j - 1;
    }
  }

  let totalCost = 0;
  for (let i = 0; i < n; i++) {
    totalCost += costMatrix[i][assignment[i]];
  }
  return { assignment: Array.from(assignment), totalCost };
}

/**
 * Stage 2: Smith's Rule / SPT Staggered Arrival inside a single 15-min interval.
 * Sorted by (not priority p_i, ascending s_hat_i).
 * t_i = T_w + D_w * (sum of s_hat_j before i / total s_hat_j in interval)
 */
function computeStaggeredArrivals(group, intervalDef) {
  const T_w = intervalDef.startMinutes;
  const D_w = intervalDef.durationMinutes || INTERVAL_DURATION_MIN;

  const sorted = [...group].sort((a, b) => {
    const ap = a.priorityFlag ? 1 : 0;
    const bp = b.priorityFlag ? 1 : 0;
    if (ap !== bp) return bp - ap; // priority=1 (not p_i = 0) first
    const as = Number(a.expectedServiceTime) || 0;
    const bs = Number(b.expectedServiceTime) || 0;
    if (as !== bs) return as - bs; // ascending s_hat_i
    return (a.createdAtMs || 0) - (b.createdAtMs || 0);
  });

  const totalServiceTime = sorted.reduce((sum, item) => sum + Math.max(0, Number(item.expectedServiceTime) || 0), 0);
  let cumulativePrev = 0;

  return sorted.map((item, idx) => {
    const sHat = Math.max(0, Number(item.expectedServiceTime) || 0);
    // Guard against division by zero
    const offsetMinutes = totalServiceTime > 0
      ? D_w * (cumulativePrev / totalServiceTime)
      : 0;
    const arrivalMinutes = T_w + offsetMinutes;
    cumulativePrev += sHat;

    return {
      ...item,
      sequencePosition: idx + 1,
      intervalTotalAllocated: sorted.length,
      offsetMinutes: Number(offsetMinutes.toFixed(2)),
      staggeredArrivalTime: formatMinutesToTime(arrivalMinutes),
      staggeredArrivalExact: formatMinutesToTimeExact(arrivalMinutes)
    };
  });
}

/**
 * Full 2-Stage PASS Batch Solver over 15-minute intervals (C_w = 5).
 *
 * @param {Object} params
 * @param {Array}  params.requests
 * @param {Array}  params.intervalsState - [{ intervalId, capacity: 5, openSlotIndices: number[] }]
 * @param {number} [params.lambda=4]
 * @param {number} [params.M=10000]
 */
function solvePASSBatch({
  requests = [],
  intervalsState = [],
  lambda = PASS_LAMBDA,
  M = PASS_UNALLOCATED_M
}) {
  const startNs = process.hrtime.bigint();
  const n = requests.length;

  const placeNodes = [];
  const intervalMetaMap = new Map();

  for (const state of intervalsState) {
    const def = getIntervalById(state.intervalId);
    if (!def) continue;
    const Cw = state.capacity || PLACES_PER_INTERVAL;
    intervalMetaMap.set(state.intervalId, { ...def, capacity: Cw });

    const openIndices = Array.isArray(state.openSlotIndices)
      ? [...state.openSlotIndices].sort((a, b) => a - b)
      : [];
    const occupiedCount = Math.max(0, Cw - openIndices.length);

    openIndices.forEach((slotIdx, idx) => {
      const mRank = occupiedCount + idx + 1; // 1..C_w
      placeNodes.push({
        intervalId: state.intervalId,
        slotIndex: slotIdx,
        mRank,
        Cw
      });
    });
  }

  const S = placeNodes.length;
  const totalCols = S + n;

  const enriched = requests.map((req, idx) => {
    const pFlag = req.priorityFlag ? 1 : 0;
    const hFlag = req.missedFlag ? 1 : 0;
    const itemCount = req.cartItemCount ?? (Array.isArray(req.items) ? req.items.length : 0);
    const sHat = req.expectedServiceTime !== undefined
      ? Math.max(0, Number(req.expectedServiceTime))
      : computeExpectedServiceTime(itemCount);
    const omega = computePriorityWeight(pFlag, hFlag);
    const prefs = Array.isArray(req.preferences)
      ? Array.from(new Set(req.preferences.filter(Boolean))).slice(0, 3)
      : [];
    return {
      ...req,
      _idx: idx,
      priorityFlag: pFlag,
      missedFlag: hFlag,
      cartItemCount: itemCount,
      expectedServiceTime: sHat,
      omega,
      preferences: prefs
    };
  });

  if (n === 0) {
    return {
      algorithm: 'PASS',
      lambda,
      M,
      capacityPerInterval: PLACES_PER_INTERVAL,
      allocations: [],
      unallocated: [],
      metrics: computeMetrics([], [], 0, 0)
    };
  }

  // Stage 1: Cost matrix n x (S + n)
  const costMatrix = Array.from({ length: n }, (_, i) => {
    const req = enriched[i];
    const row = new Float64Array(totalCols);
    row.fill(FORBIDDEN_EDGE_COST);

    for (let j = 0; j < S; j++) {
      const node = placeNodes[j];
      const prefRank = req.preferences.indexOf(node.intervalId);
      if (prefRank === -1) continue;
      const rPrime = preferenceCost(prefRank);
      const loadTerm = (lambda * (node.mRank - 1)) / node.Cw;
      row[j] = rPrime + loadTerm;
    }

    // Per-request unallocated dummy node with penalty M * omega_i
    row[S + i] = M * req.omega;
    return row;
  });

  const { assignment, totalCost } = hungarianMinCost(costMatrix);

  const byInterval = new Map();
  const unallocated = [];

  for (let i = 0; i < n; i++) {
    const req = enriched[i];
    const col = assignment[i];
    if (col < 0 || col >= S) {
      unallocated.push({
        ...req,
        reason: 'Preferred 15-min intervals full — unallocated penalty M * omega_i applied'
      });
    } else {
      const node = placeNodes[col];
      const prefIdx = req.preferences.indexOf(node.intervalId);
      const entry = {
        ...req,
        assignedIntervalId: node.intervalId,
        slotIndex: node.slotIndex,
        preferenceRank: prefIdx + 1,
        edgeCost: Number(costMatrix[i][col].toFixed(4))
      };
      if (!byInterval.has(node.intervalId)) byInterval.set(node.intervalId, []);
      byInterval.get(node.intervalId).push(entry);
    }
  }

  // Stage 2: Smith's Rule / SPT Staggered Arrival per 15-min interval
  const allocations = [];
  for (const [intervalId, group] of byInterval.entries()) {
    const def = intervalMetaMap.get(intervalId);
    const sortedSlotIndices = group.map(g => g.slotIndex).sort((a, b) => a - b);
    const staggered = computeStaggeredArrivals(group, def);

    staggered.forEach((item, idx) => {
      allocations.push({
        ...item,
        slotIndex: sortedSlotIndices[idx],
        intervalLabel24: def.label24,
        intervalLabelEn: def.labelEn,
        windowId: def.windowId
      });
    });
  }

  const orderMap = new Map(INTERVALS.map((iv, idx) => [iv.intervalId, idx]));
  allocations.sort((a, b) => {
    const ia = orderMap.get(a.assignedIntervalId) ?? 999;
    const ib = orderMap.get(b.assignedIntervalId) ?? 999;
    if (ia !== ib) return ia - ib;
    return a.sequencePosition - b.sequencePosition;
  });

  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  return {
    algorithm: 'PASS',
    lambda,
    M,
    capacityPerInterval: PLACES_PER_INTERVAL,
    allocations,
    unallocated,
    metrics: computeMetrics(allocations, unallocated, totalCost, elapsedMs)
  };
}

/**
 * Recommends the best 15-min interval(s) using PASS priority weight & crowd rules.
 * Does NOT reserve or bypass atomic locking — only proposes candidates.
 */
function recommendBestIntervals({
  intervalsSnapshot = [],
  priorityFlag = 0,
  missedFlag = 0,
  cartItemCount = 3,
  preferredSession = null,
  lambda = PASS_LAMBDA,
  limit = 3
}) {
  const omega = computePriorityWeight(priorityFlag, missedFlag);
  const sHat = computeExpectedServiceTime(cartItemCount);
  const candidates = [];

  for (const iv of intervalsSnapshot) {
    if (iv.isPassed) continue;
    const openSlots = (iv.slots || []).filter(s => s.status === 'AVAILABLE');
    if (openSlots.length === 0) continue;

    const cap = iv.capacity || PLACES_PER_INTERVAL;
    const occupied = cap - openSlots.length;
    const fillRatio = occupied / Math.max(1, cap);
    const loadCost = (lambda * occupied) / Math.max(1, cap); // lambda*(m-1)/C_w for next m

    // Priority citizens gently favor earlier open intervals with low crowd
    const sessionPenalty = preferredSession && iv.session !== preferredSession ? 2.0 : 0;
    const earlyBonus = priorityFlag ? (iv.startMinutes - 510) / 1000 : 0;
    const score = loadCost + sessionPenalty + earlyBonus + (fillRatio * 2);

    const reasons = [];
    if (fillRatio === 0) reasons.push('0% crowd (wide open)');
    else if (fillRatio < 0.4) reasons.push(`Low crowd (${Math.round(fillRatio * 100)}% full)`);
    else if (fillRatio <= 0.75) reasons.push(`Moderate crowd (${Math.round(fillRatio * 100)}% full)`);
    else reasons.push(`Last ${openSlots.length} open slot(s)`);

    if (priorityFlag) reasons.push(`Priority ω=${omega} fast-track`);
    else if (missedFlag) reasons.push(`Missed-slot recovery ω=${omega}`);

    candidates.push({
      intervalId: iv.intervalId,
      windowId: iv.windowId,
      session: iv.session,
      label24: iv.label24,
      labelEn: iv.labelEn,
      suggestedSlotIndex: openSlots[0].slotIndex,
      availableCount: openSlots.length,
      capacity: cap,
      fillRatio: Number(fillRatio.toFixed(3)),
      crowdLevel: fillRatio < 0.4 ? 'LOW' : fillRatio <= 0.75 ? 'MODERATE' : 'HIGH',
      score: Number(score.toFixed(4)),
      omega,
      expectedServiceTime: sHat,
      reason: reasons.join(' • ')
    });
  }

  candidates.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.intervalId.localeCompare(b.intervalId);
  });

  return {
    omega,
    expectedServiceTime: sHat,
    best: candidates[0] || null,
    choices: candidates.slice(0, limit)
  };
}

function computeMetrics(allocations, unallocated, totalCost, elapsedMs) {
  const totalRequests = allocations.length + unallocated.length;
  const priorityAllocated = allocations.filter(a => a.priorityFlag).length;
  const priorityTotal = priorityAllocated + unallocated.filter(u => u.priorityFlag).length;
  return {
    totalRequests,
    allocatedCount: allocations.length,
    unallocatedCount: unallocated.length,
    allocationRatePct: totalRequests > 0 ? Number(((allocations.length / totalRequests) * 100).toFixed(1)) : 0,
    priorityAllocated,
    priorityTotal,
    prioritySatisfactionPct: priorityTotal > 0 ? Number(((priorityAllocated / priorityTotal) * 100).toFixed(1)) : 100,
    firstChoiceCount: allocations.filter(a => a.preferenceRank === 1).length,
    secondChoiceCount: allocations.filter(a => a.preferenceRank === 2).length,
    thirdChoiceCount: allocations.filter(a => a.preferenceRank === 3).length,
    objectiveCost: Number(totalCost.toFixed(2)),
    solveTimeMs: Number(elapsedMs.toFixed(2))
  };
}

module.exports = {
  PASS_LAMBDA,
  PASS_UNALLOCATED_M,
  computePriorityWeight,
  computeExpectedServiceTime,
  preferenceCost,
  hungarianMinCost,
  computeStaggeredArrivals,
  solvePASSBatch,
  recommendBestIntervals
};
