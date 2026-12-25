import { AppError } from '../lib/errors.js';

/**
 * Pure FEFO batch allocator: picks earliest expiryDate first (null expiry last),
 * breaking ties by createdAt ascending.
 */
export function allocateFefoBatches(batches, requestedQty) {
  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {
    throw new AppError(400, 'Jumlah barang harus bilangan bulat positif.');
  }

  const sorted = [...batches]
    .filter((b) => b.qty > 0)
    .sort((a, b) => {
      const ta = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.POSITIVE_INFINITY;
      const tb = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.POSITIVE_INFINITY;
      if (ta !== tb) return ta - tb;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

  let remaining = requestedQty;
  const allocations = [];
  for (const batch of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(batch.qty, remaining);
    allocations.push({ batch, take });
    remaining -= take;
  }

  if (remaining > 0) {
    const available = requestedQty - remaining;
    throw new AppError(400, `Stok tidak mencukupi. Tersedia ${available}, diminta ${requestedQty}.`);
  }

  return allocations;
}

/**
 * Pure profit summary helper used by finance & statistics endpoints.
 * Laba kotor = revenue - HPP; Laba bersih = laba kotor - biaya operasional.
 */
export function computeProfitSummary({ revenue = 0, hpp = 0, operationalCost = 0, restockExpense = 0 }) {
  const grossProfit = revenue - hpp;
  const netProfit = grossProfit - operationalCost;
  const totalExpense = restockExpense + operationalCost;
  return {
    totalIncome: revenue,
    totalExpense,
    restockExpense,
    operationalCost,
    hpp,
    grossProfit,
    netProfit,
  };
}

export function classifyBatchStatus(expiryDate, expiryDaysThreshold = 30, now = new Date()) {
  if (!expiryDate) return { status: 'aman', daysLeft: null };
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const exp = new Date(expiryDate);
  exp.setUTCHours(0, 0, 0, 0);
  const daysLeft = Math.floor((exp.getTime() - today.getTime()) / 86400000);
  if (daysLeft < 0) return { status: 'kedaluwarsa', daysLeft };
  if (daysLeft <= expiryDaysThreshold) return { status: 'segera', daysLeft };
  return { status: 'aman', daysLeft };
}

export function classifyStockStatus(totalQty, minStock) {
  if (totalQty <= 0) return 'habis';
  if (totalQty <= minStock) return 'menipis';
  return 'aman';
}
