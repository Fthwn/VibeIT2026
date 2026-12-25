import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { computeStoreAlerts, getAlertSettings } from '../services/alert.service.js';

const router = Router();
router.use(authRequired);

const settingsSchema = z.object({
  lowStockThreshold: z.coerce.number().int().min(0).max(10000),
  expiryDaysThreshold: z.coerce.number().int().min(1).max(365),
});

router.get(
  '/alerts',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const [computed, notifications, unreadCount] = await Promise.all([
      computeStoreAlerts(storeId),
      prisma.notification.findMany({ where: { storeId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.notification.count({ where: { storeId, isRead: false } }),
    ]);

    res.json({
      settings: computed.settings,
      summary: {
        lowStockCount: computed.lowStock.length,
        expiringSoonCount: computed.expiringSoon.length,
        expiredCount: computed.expired.length,
        unreadCount,
      },
      lowStock: computed.lowStock,
      expiringSoon: computed.expiringSoon,
      expired: computed.expired,
      notifications,
    });
  })
);

router.patch(
  '/alerts/:id/read',
  asyncHandler(async (req, res) => {
    const existing = await prisma.notification.findFirst({
      where: { id: req.params.id, storeId: req.user.storeId },
    });
    if (!existing) throw new AppError(404, 'Notifikasi tidak ditemukan.');
    const item = await prisma.notification.update({
      where: { id: existing.id },
      data: { isRead: true },
    });
    res.json({ notification: item });
  })
);

router.post(
  '/alerts/read-all',
  asyncHandler(async (req, res) => {
    await prisma.notification.updateMany({
      where: { storeId: req.user.storeId, isRead: false },
      data: { isRead: true },
    });
    res.json({ ok: true });
  })
);

router.get(
  '/settings/alerts',
  asyncHandler(async (req, res) => {
    const settings = await getAlertSettings(req.user.storeId);
    res.json({ settings });
  })
);

router.put(
  '/settings/alerts',
  validate(settingsSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const settings = await prisma.alertSetting.upsert({
      where: { storeId },
      update: req.body,
      create: { storeId, ...req.body },
    });
    res.json({ settings });
  })
);

export default router;
