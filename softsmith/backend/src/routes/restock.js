import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(authRequired);

const restockSchema = z.object({
  productId: z.string().min(1, 'Produk wajib dipilih'),
  qty: z.coerce.number().int().positive('Jumlah restock harus lebih dari 0'),
  kodeBatch: z.string().trim().min(1, 'Kode batch wajib diisi').max(60),
  expiryDate: z.string().optional().nullable().transform((v) => (v ? new Date(v) : null)),
  hargaBeli: z.coerce.number().int().min(0, 'Harga beli tidak boleh negatif'),
});

router.post(
  '/',
  validate(restockSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { productId, qty, kodeBatch, expiryDate, hargaBeli } = req.body;

    const product = await prisma.product.findFirst({
      where: { id: productId, storeId, archivedAt: null },
    });
    if (!product) throw new AppError(404, 'Produk tidak ditemukan.');

    const total = qty * hargaBeli;
    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.create({
        data: { productId, kodeBatch, qty, expiryDate, hargaBeli },
      });
      const restock = await tx.restock.create({
        data: { storeId, productId, batchId: batch.id, qty, hargaBeli, total },
      });
      await tx.stockMovement.create({
        data: { productId, batchId: batch.id, tipe: 'in', qty, refType: 'restock', refId: restock.id },
      });
      await tx.financeEntry.create({
        data: {
          storeId,
          type: 'expense',
          amount: total,
          refType: 'restock',
          refId: restock.id,
          note: `Restock ${product.nama} (${kodeBatch}) x${qty}`,
        },
      });
      return { restock, batch, product: { id: product.id, nama: product.nama, satuan: product.satuan } };
    });

    res.status(201).json(result);
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to) to.setUTCHours(23, 59, 59, 999);

    const where = { storeId };
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }

    const items = await prisma.restock.findMany({
      where,
      include: {
        product: { select: { id: true, nama: true, satuan: true, barcode: true } },
        batch: { select: { id: true, kodeBatch: true, expiryDate: true, qty: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ items });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const item = await prisma.restock.findFirst({
      where: { id: req.params.id, storeId: req.user.storeId },
      include: { product: true, batch: true },
    });
    if (!item) throw new AppError(404, 'Riwayat restock tidak ditemukan.');
    res.json({ item });
  })
);

export default router;
