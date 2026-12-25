import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { classifyBatchStatus, classifyStockStatus } from '../services/inventory.service.js';
import { getAlertSettings } from '../services/alert.service.js';

const router = Router();
router.use(authRequired);

const createProductSchema = z.object({
  nama: z.string().trim().min(1, 'Nama produk wajib diisi').max(120),
  kategori: z.string().trim().min(1).max(60).default('Umum'),
  satuan: z.string().trim().min(1).max(30).default('pcs'),
  barcode: z.string().trim().max(64).optional().nullable().transform((v) => (v ? v : null)),
  hargaJual: z.coerce.number().int().min(0, 'Harga jual tidak boleh negatif'),
  minStock: z.coerce.number().int().min(0).default(5),
  imageUrl: z.string().trim().url().optional().nullable().or(z.literal('')).transform((v) => (v ? v : null)),
  initialStock: z.coerce.number().int().min(0).optional(),
  initialBatchCode: z.string().trim().max(50).optional(),
  initialExpiryDate: z.string().optional().nullable(),
  initialHargaBeli: z.coerce.number().int().min(0).optional(),
});

const updateProductSchema = z.object({
  nama: z.string().trim().min(1).max(120).optional(),
  kategori: z.string().trim().min(1).max(60).optional(),
  satuan: z.string().trim().min(1).max(30).optional(),
  barcode: z.string().trim().max(64).optional().nullable().transform((v) => (v === undefined ? undefined : v || null)),
  hargaJual: z.coerce.number().int().min(0).optional(),
  minStock: z.coerce.number().int().min(0).optional(),
  imageUrl: z.string().trim().url().optional().nullable().or(z.literal('')).transform((v) => (v === undefined ? undefined : v || null)),
});

function decorateProduct(product, expiryDaysThreshold) {
  const activeBatches = (product.batches || []).filter((b) => b.qty > 0);
  const totalStock = activeBatches.reduce((sum, b) => sum + b.qty, 0);
  const stockStatus = classifyStockStatus(totalStock, product.minStock);

  let expiryStatus = 'aman';
  let nearestExpiry = null;
  for (const b of activeBatches) {
    if (!b.expiryDate) continue;
    const { status, daysLeft } = classifyBatchStatus(b.expiryDate, expiryDaysThreshold);
    if (!nearestExpiry || new Date(b.expiryDate) < new Date(nearestExpiry)) {
      nearestExpiry = b.expiryDate;
    }
    if (status === 'kedaluwarsa') expiryStatus = 'kedaluwarsa';
    else if (status === 'segera' && expiryStatus !== 'kedaluwarsa') expiryStatus = 'segera';
    b.expiryStatus = status;
    b.daysLeft = daysLeft;
  }

  return {
    id: product.id,
    nama: product.nama,
    kategori: product.kategori,
    satuan: product.satuan,
    barcode: product.barcode,
    hargaJual: product.hargaJual,
    minStock: product.minStock,
    imageUrl: product.imageUrl,
    createdAt: product.createdAt,
    archivedAt: product.archivedAt,
    totalStock,
    stockStatus,
    expiryStatus,
    nearestExpiry,
    batches: (product.batches || []).map((b) => {
      const info = classifyBatchStatus(b.expiryDate, expiryDaysThreshold);
      return {
        id: b.id,
        kodeBatch: b.kodeBatch,
        qty: b.qty,
        expiryDate: b.expiryDate,
        hargaBeli: b.hargaBeli,
        createdAt: b.createdAt,
        status: info.status,
        daysLeft: info.daysLeft,
      };
    }),
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const search = String(req.query.search || '').trim();
    const kategori = String(req.query.kategori || '').trim();
    const sort = String(req.query.sort || 'createdAt');
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));

    const where = { storeId, archivedAt: null };
    if (kategori && kategori !== 'all') where.kategori = kategori;
    if (search) {
      where.OR = [
        { nama: { contains: search, mode: 'insensitive' } },
        { barcode: { contains: search, mode: 'insensitive' } },
      ];
    }

    const orderBy =
      sort === 'nama' ? { nama: 'asc' } : sort === 'hargaJual' ? { hargaJual: 'asc' } : { createdAt: 'desc' };

    const settings = await getAlertSettings(storeId);
    const [total, rows, categories] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.product.findMany({
        where: { storeId, archivedAt: null },
        select: { kategori: true },
        distinct: ['kategori'],
      }),
    ]);

    let items = rows.map((p) => decorateProduct(p, settings.expiryDaysThreshold));
    if (sort === 'stok') {
      items = items.sort((a, b) => a.totalStock - b.totalStock);
    }

    res.json({
      items,
      categories: categories.map((c) => c.kategori).sort(),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.get(
  '/barcode/:code',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const code = String(req.params.code || '').trim();
    const product = await prisma.product.findFirst({
      where: { storeId, barcode: code, archivedAt: null },
      include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
    });
    if (!product) throw new AppError(404, 'Produk dengan barcode tersebut tidak ditemukan.');
    const settings = await getAlertSettings(storeId);
    res.json({ product: decorateProduct(product, settings.expiryDaysThreshold) });
  })
);

router.get(
  '/lookup/:code',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const code = String(req.params.code || '').trim();
    const existing = await prisma.product.findFirst({
      where: { storeId, barcode: code, archivedAt: null },
      include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
    });
    if (existing) {
      const settings = await getAlertSettings(storeId);
      return res.json({ source: 'local', product: decorateProduct(existing, settings.expiryDaysThreshold) });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(`https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(code)}.json`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        if (data.status === 1 && data.product) {
          return res.json({
            source: 'openfoodfacts',
            suggestion: {
              barcode: code,
              nama: data.product.product_name || '',
              kategori: (data.product.categories || '').split(',')[0]?.trim() || 'Umum',
              imageUrl: data.product.image_small_url || null,
            },
          });
        }
      }
    } catch {
      // External lookup is optional; return clean not-found result
    }

    return res.json({ source: 'none', suggestion: null });
  })
);

router.post(
  '/',
  validate(createProductSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const {
      nama,
      kategori,
      satuan,
      barcode,
      hargaJual,
      minStock,
      imageUrl,
      initialStock,
      initialBatchCode,
      initialExpiryDate,
      initialHargaBeli,
    } = req.body;

    if (barcode) {
      const dup = await prisma.product.findFirst({ where: { storeId, barcode } });
      if (dup) throw new AppError(409, 'Barcode sudah digunakan oleh produk lain di toko ini.');
    }

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: { storeId, nama, kategori, satuan, barcode, hargaJual, minStock, imageUrl },
      });

      if (initialStock && initialStock > 0) {
        const expiryDate = initialExpiryDate ? new Date(initialExpiryDate) : null;
        const hargaBeli = initialHargaBeli ?? 0;
        const kodeBatch = initialBatchCode || `INIT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
        const batch = await tx.batch.create({
          data: { productId: product.id, kodeBatch, qty: initialStock, expiryDate, hargaBeli },
        });
        await tx.stockMovement.create({
          data: { productId: product.id, batchId: batch.id, tipe: 'in', qty: initialStock, refType: 'initial', refId: product.id },
        });
        if (hargaBeli > 0) {
          const total = initialStock * hargaBeli;
          const restock = await tx.restock.create({
            data: { storeId, productId: product.id, batchId: batch.id, qty: initialStock, hargaBeli, total },
          });
          await tx.financeEntry.create({
            data: { storeId, type: 'expense', amount: total, refType: 'restock', refId: restock.id, note: `Stok awal ${nama} (${kodeBatch})` },
          });
        }
      }

      return tx.product.findUnique({
        where: { id: product.id },
        include: { batches: { orderBy: { expiryDate: 'asc' } } },
      });
    });

    const settings = await getAlertSettings(storeId);
    res.status(201).json({ product: decorateProduct(created, settings.expiryDaysThreshold) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, storeId },
      include: {
        batches: { orderBy: { expiryDate: 'asc' } },
        stockMovements: { orderBy: { createdAt: 'desc' }, take: 30 },
      },
    });
    if (!product) throw new AppError(404, 'Produk tidak ditemukan.');
    const settings = await getAlertSettings(storeId);
    res.json({
      product: {
        ...decorateProduct(product, settings.expiryDaysThreshold),
        stockMovements: product.stockMovements,
      },
    });
  })
);

router.put(
  '/:id',
  validate(updateProductSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const existing = await prisma.product.findFirst({ where: { id: req.params.id, storeId } });
    if (!existing) throw new AppError(404, 'Produk tidak ditemukan.');

    if (req.body.barcode && req.body.barcode !== existing.barcode) {
      const dup = await prisma.product.findFirst({ where: { storeId, barcode: req.body.barcode } });
      if (dup) throw new AppError(409, 'Barcode sudah dipakai produk lain.');
    }

    const updated = await prisma.product.update({
      where: { id: existing.id },
      data: req.body,
      include: { batches: { orderBy: { expiryDate: 'asc' } } },
    });
    const settings = await getAlertSettings(storeId);
    res.json({ product: decorateProduct(updated, settings.expiryDaysThreshold) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const existing = await prisma.product.findFirst({ where: { id: req.params.id, storeId, archivedAt: null } });
    if (!existing) throw new AppError(404, 'Produk tidak ditemukan.');

    await prisma.product.update({
      where: { id: existing.id },
      data: { archivedAt: new Date() },
    });
    res.json({ ok: true });
  })
);

export default router;
