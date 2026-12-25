import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { allocateFefoBatches } from '../services/inventory.service.js';

const router = Router();
router.use(authRequired);

const saleSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.coerce.number().int().positive('Jumlah harus lebih dari 0'),
      })
    )
    .min(1, 'Keranjang tidak boleh kosong'),
  paymentMethod: z.enum(['tunai', 'qris', 'transfer']).default('tunai'),
  paidAmount: z.coerce.number().int().min(0, 'Jumlah bayar tidak boleh negatif'),
});

router.post(
  '/',
  validate(saleSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { items, paymentMethod, paidAmount } = req.body;

    // Aggregate duplicate productId entries in the cart
    const grouped = new Map();
    for (const item of items) {
      grouped.set(item.productId, (grouped.get(item.productId) || 0) + item.qty);
    }

    const receipt = await prisma.$transaction(async (tx) => {
      let total = 0;
      let totalCost = 0;
      const saleItemsData = [];
      const stockUpdates = [];

      for (const [productId, qty] of grouped.entries()) {
        const product = await tx.product.findFirst({
          where: { id: productId, storeId, archivedAt: null },
          include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
        });
        if (!product) throw new AppError(404, 'Salah satu produk tidak ditemukan atau sudah diarsipkan.');

        const allocations = allocateFefoBatches(product.batches, qty);
        for (const { batch, take } of allocations) {
          const subtotal = take * product.hargaJual;
          total += subtotal;
          totalCost += take * batch.hargaBeli;
          saleItemsData.push({
            productId: product.id,
            batchId: batch.id,
            qty: take,
            price: product.hargaJual,
            cost: batch.hargaBeli,
            subtotal,
          });
          stockUpdates.push({ batchId: batch.id, productId: product.id, take });
        }
      }

      if (paidAmount < total) {
        throw new AppError(400, `Pembayaran kurang. Total ${total}, dibayar ${paidAmount}.`);
      }

      const change = paidAmount - total;
      const sale = await tx.sale.create({
        data: {
          storeId,
          total,
          totalCost,
          paymentMethod,
          paidAmount,
          change,
          items: { create: saleItemsData },
        },
        include: {
          items: {
            include: {
              product: { select: { id: true, nama: true, satuan: true, barcode: true } },
              batch: { select: { id: true, kodeBatch: true, expiryDate: true } },
            },
          },
        },
      });

      for (const u of stockUpdates) {
        // Guard against race conditions on concurrent sales
        const updated = await tx.batch.updateMany({
          where: { id: u.batchId, qty: { gte: u.take } },
          data: { qty: { decrement: u.take } },
        });
        if (updated.count === 0) {
          throw new AppError(409, 'Stok batch berubah saat transaksi berlangsung. Silakan coba lagi.');
        }
        await tx.stockMovement.create({
          data: {
            productId: u.productId,
            batchId: u.batchId,
            tipe: 'out',
            qty: u.take,
            refType: 'sale',
            refId: sale.id,
          },
        });
      }

      await tx.financeEntry.create({
        data: {
          storeId,
          type: 'income',
          amount: total,
          refType: 'sale',
          refId: sale.id,
          note: `Penjualan ${paymentMethod.toUpperCase()} (${sale.items.length} item batch)`,
        },
      });

      return sale;
    });

    res.status(201).json({ sale: receipt });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to) to.setUTCHours(23, 59, 59, 999);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));

    const where = { storeId };
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }

    const [total, items] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.findMany({
        where,
        include: {
          items: {
            include: {
              product: { select: { id: true, nama: true, satuan: true } },
              batch: { select: { id: true, kodeBatch: true, expiryDate: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    res.json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findFirst({
      where: { id: req.params.id, storeId: req.user.storeId },
      include: {
        items: {
          include: {
            product: { select: { id: true, nama: true, satuan: true, barcode: true } },
            batch: { select: { id: true, kodeBatch: true, expiryDate: true } },
          },
        },
      },
    });
    if (!sale) throw new AppError(404, 'Transaksi penjualan tidak ditemukan.');
    res.json({ sale });
  })
);

export default router;
