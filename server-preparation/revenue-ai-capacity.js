// Offline preparation only. Never imported by a live endpoint.
// No banking, provider, database or environment access. All money is USD
// microdollars. Evidence flags are a contract for a future trusted server
// reconciler, NOT proof of settlement and never accepted from a customer.
const money = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => money(n) && n > 0;
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const periodOf = now => new Date(now * 1000).toISOString().slice(0, 7);

export function planRevenueCapacity(snapshot, now) {
  const closed = {eligible: false, additionalCeilingMicros: 0};
  if (!record(snapshot) || !money(now) || now > 253402300799) return closed;
  const {currency, period, asOf, expiresAt, verified, releasedPrincipalMicros,
    feesMicros, taxesMicros, expensesMicros, disputeBufferMicros,
    operatingCashAvailableMicros, approvedAdditionalCeilingMicros} = snapshot;
  if (currency !== 'USD' || period !== periodOf(now) ||
      !money(asOf) || !money(expiresAt) || asOf > now ||
      expiresAt <= now || expiresAt <= asOf ||
      !record(verified) ||
      !['providerSettlement', 'refundWindowAndDisputes', 'reserveReleaseReconciliation',
        'operatingBankBalance', 'expenseAndTaxProvision', 'ownerApproval']
        .every(key => Object.hasOwn(verified, key) && verified[key] === true) ||
      ![releasedPrincipalMicros, feesMicros, taxesMicros, expensesMicros,
        disputeBufferMicros, operatingCashAvailableMicros,
        approvedAdditionalCeilingMicros].every(money)) return closed;
  // releasedPrincipal is gross subscription principal actually released after
  // reconciliation; excludes held receipts, tips and mere settlement candidates.
  // Cash is independently verified unrestricted operating cash AFTER obligations
  // and existing commitments; it is a second cap, not additional revenue.
  let net = releasedPrincipalMicros;
  for (const cost of [feesMicros, taxesMicros, expensesMicros, disputeBufferMicros])
    net = Math.max(0, net - cost);
  return {eligible: true, additionalCeilingMicros: Math.min(net,
    operatingCashAvailableMicros, approvedAdditionalCeilingMicros)};
}

// Server-classified task only; never trust a client to choose a cheaper tier.
// Local deterministic tools must not consume AI allowance. Unknown tasks fail
// closed. No pricing, provider identity or approval inferred.
const taskTypes = new Set(['simple', 'complex', 'research']);
const routeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const local = reason => ({kind: 'local-alternative', reason, aiGenerated: false, routes: []});
export function planContinuity({task, optIn, capacity, routes} = {}) {
  if (task === 'deterministic') return local('deterministic-tool');
  if (!taskTypes.has(task) || optIn !== true) return local('not-enabled');
  if (capacity?.eligible !== true || !positive(capacity.additionalCeilingMicros))
    return local('budget-unavailable');
  if (!Array.isArray(routes) || routes.length > 20) return local('route-unavailable');
  const seen = new Set();
  const approved = [];
  for (const route of routes) {
    if (!record(route) || !routeId(route.id) || seen.has(route.id))
      return local('invalid-route-configuration');
    seen.add(route.id);
    if (route.approved !== true || route.costVerified !== true ||
        !taskTypes.has(route.task) || !positive(route.maxCostMicros) ||
        !positive(route.maxInputTokens) || !positive(route.maxOutputTokens)) continue;
    if (route.task === task && route.maxCostMicros <= capacity.additionalCeilingMicros)
      approved.push({id: route.id, maxCostMicros: route.maxCostMicros,
        maxInputTokens: route.maxInputTokens, maxOutputTokens: route.maxOutputTokens});
  }
  approved.sort((a,b) => a.maxCostMicros - b.maxCostMicros ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!approved.length) return local('route-unavailable');
  // Limit to one fallback and keep the combined worst-case cost under the cap.
  const first = approved[0];
  const fallback = approved.slice(1).find(r =>
    r.maxCostMicros <= capacity.additionalCeilingMicros - first.maxCostMicros);
  return {kind: 'route-plan', aiGenerated: false, routes: fallback ? [first, fallback] : [first]};
}

// Rehearsal orchestration only. Adapters must be test doubles; the live chat
// handler remains unchanged. The future integration must re-check authenticated
// entitlement, rate limits, actual token/search bounds and reserve atomically
// against both existing and revenue-backed ceilings for EACH attempt.
// Never retry uncertain outcomes or undo a reservation on a provider error.
export async function rehearseContinuity(input, {reserveMock, providerMock} = {}) {
  const plan = planContinuity(input);
  if (plan.kind !== 'route-plan') return plan;
  if (typeof reserveMock !== 'function' || typeof providerMock !== 'function')
    return local('mock-adapter-unavailable');
  for (const route of plan.routes) {
    try {
      if (await reserveMock({...route}) !== true) return local('reservation-denied');
      const result = await providerMock({...route});
      if (result?.status === 'ok' && typeof result.text === 'string' && result.text.trim())
        return {kind: 'mock-response', aiGenerated: false, routeId: route.id, text: result.text};
      // Only an explicit pre-dispatch failure permits fallback; the first
      // reservation remains counted even though no request was dispatched.
      if (result?.status !== 'not-dispatched') return local('provider-unavailable');
    } catch {
      return local('provider-or-reservation-unavailable');
    }
  }
  return local('provider-unavailable');
}
