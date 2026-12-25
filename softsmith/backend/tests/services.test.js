import { describe, expect, it } from 'vitest';
import {
  allocateFefoBatches,
  classifyBatchStatus,
  classifyStockStatus,
  computeProfitSummary,
} from '../src/services/inventory.service.js';
import { toCsv } from '../src/lib/csv.js';
import { sanitizeUserMessage } from '../src/services/ai.service.js';

describe('allocateFefoBatches', () => {
  it('picks earliest expiry first and splits across batches', () => {
    const batches = [
      { id: 'late', qty: 10, expiryDate: '2027-06-01', createdAt: '2026-01-01' },
      { id: 'soon', qty: 3, expiryDate: '2026-12-30', createdAt: '2026-02-01' },
      { id: 'none', qty: 5, expiryDate: null, createdAt: '2026-01-01' },
    ];
    const result = allocateFefoBatches(batches, 5);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ take: 3, batch: { id: 'soon' } });
    expect(result[1]).toMatchObject({ take: 2, batch: { id: 'late' } });
  });

  it('throws when total stock is insufficient', () => {
    const batches = [{ id: 'b1', qty: 2, expiryDate: '2027-01-01', createdAt: '2026-01-01' }];
    expect(() => allocateFefoBatches(batches, 5)).toThrow(/Stok tidak mencukupi/);
  });

  it('skips empty batches and puts null expiry last', () => {
    const batches = [
      { id: 'zero', qty: 0, expiryDate: '2026-01-01', createdAt: '2026-01-01' },
      { id: 'noexp', qty: 4, expiryDate: null, createdAt: '2026-01-01' },
      { id: 'withexp', qty: 2, expiryDate: '2027-02-01', createdAt: '2026-03-01' },
    ];
    const result = allocateFefoBatches(batches, 3);
    expect(result[0].batch.id).toBe('withexp');
    expect(result[0].take).toBe(2);
    expect(result[1].batch.id).toBe('noexp');
    expect(result[1].take).toBe(1);
  });
});

describe('computeProfitSummary', () => {
  it('computes gross profit and net profit consistently', () => {
    const summary = computeProfitSummary({
      revenue: 500000,
      hpp: 320000,
      operationalCost: 80000,
      restockExpense: 200000,
    });
    expect(summary.grossProfit).toBe(180000);
    expect(summary.netProfit).toBe(100000);
    expect(summary.totalExpense).toBe(280000);
  });
});

describe('status classifiers', () => {
  it('classifies batch expiry status', () => {
    const now = new Date('2026-12-25T00:00:00Z');
    expect(classifyBatchStatus('2026-12-20', 30, now).status).toBe('kedaluwarsa');
    expect(classifyBatchStatus('2027-01-05', 30, now).status).toBe('segera');
    expect(classifyBatchStatus('2027-06-01', 30, now).status).toBe('aman');
    expect(classifyBatchStatus(null, 30, now).status).toBe('aman');
  });

  it('classifies stock status', () => {
    expect(classifyStockStatus(0, 5)).toBe('habis');
    expect(classifyStockStatus(5, 5)).toBe('menipis');
    expect(classifyStockStatus(6, 5)).toBe('aman');
  });
});

describe('security helpers', () => {
  it('neutralizes CSV formula injection and escapes quotes', () => {
    const csv = toCsv(['Nama', 'Catatan'], [['=SUM(A1)', 'A "B"']]);
    expect(csv).toContain(`"'=SUM(A1)"`);
    expect(csv).toContain('"A ""B"""');
  });

  it('sanitizes control characters and trims AI message length', () => {
    const cleaned = sanitizeUserMessage('  Halo\u0000 dunia  ');
    expect(cleaned).toBe('Halo dunia');
    expect(sanitizeUserMessage('a'.repeat(1500)).length).toBe(1000);
  });
});
