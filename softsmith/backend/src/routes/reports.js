import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { formatDateOnly, toCsv } from '../lib/csv.js';

const router = Router();
router.use(authRequired);

function sendCsv(res, filename, content) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}

router.get(
  '/sales.csv',
  asyncHandler(async (req, res) => {
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to) to.setUTCHours(23, 59, 59, 999);

    const sales = await prisma.sale.findMany({
      where: {
        storeId: req.user.storeId,
        ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });

    const rows = sales.map((s) => [
      s.id,
      formatDateOnly(s.createdAt),
      s.paymentMethod,
      s.items.reduce((sum, i) => sum + i.qty, 0),
      s.total,
      s.totalCost,
      s.total - s.totalCost,
      s.paidAmount,
      s.change,
    ]);
    const csv = toCsv(
      ['ID', 'Tanggal', 'Metode Bayar', 'Qty Item', 'Total', 'HPP', 'Laba Kotor', 'Dibayar', 'Kembalian'],
      rows
    );
    sendCsv(res, 'laporan-penjualan.csv', csv);
  })
);

router.get(
  '/finance.csv',
  asyncHandler(async (req, res) => {
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to) to.setUTCHours(23, 59, 59, 999);

    const entries = await prisma.financeEntry.findMany({
      where: {
        storeId: req.user.storeId,
        ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const rows = entries.map((e) => [
      formatDateOnly(e.createdAt),
      e.type === 'income' ? 'Pemasukan' : 'Pengeluaran',
      e.refType,
      e.amount,
      e.note || '',
    ]);
    sendCsv(res, 'laporan-keuangan.csv', toCsv(['Tanggal', 'Tipe', 'Sumber', 'Nominal', 'Catatan'], rows));
  })
);

router.get(
  '/stock.csv',
  asyncHandler(async (req, res) => {
    const products = await prisma.product.findMany({
      where: { storeId: req.user.storeId, archivedAt: null },
      include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
      orderBy: { nama: 'asc' },
    });

    const rows = [];
    for (const p of products) {
      if (!p.batches.length) {
        rows.push([p.nama, p.kategori, p.barcode || '', 0, p.satuan, p.hargaJual, '', '', '']);
      } else {
        for (const b of p.batches) {
          rows.push([
            p.nama,
            p.kategori,
            p.barcode || '',
            b.qty,
            p.satuan,
            p.hargaJual,
            b.kodeBatch,
            b.hargaBeli,
            formatDateOnly(b.expiryDate),
          ]);
        }
      }
    }
    sendCsv(
      res,
      'laporan-stok.csv',
      toCsv(['Produk', 'Kategori', 'Barcode', 'Qty Batch', 'Satuan', 'Harga Jual', 'Kode Batch', 'Harga Beli', 'Kedaluwarsa'], rows)
    );
  })
);

export default router;
