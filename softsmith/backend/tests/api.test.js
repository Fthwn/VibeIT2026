import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

const hasDb = Boolean(process.env.RUN_DB_TESTS === '1' && process.env.DATABASE_URL);

describe('health and auth guard', () => {
  it('returns 200 on /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rejects protected routes without token', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(401);
  });

  it('rejects cron endpoint without valid secret', async () => {
    const res = await request(app).post('/api/cron/check-expiry');
    expect(res.status).toBe(401);
  });
});

describe.skipIf(!hasDb)('database integration (auth, FEFO, multi-tenant, finance, reports)', () => {
  const suffix = `${Date.now()}`;
  let tokenA = '';
  let tokenB = '';
  let storeAId = '';
  let storeBId = '';
  let productId = '';

  afterAll(async () => {
    for (const id of [storeAId, storeBId]) {
      if (!id) continue;
      await prisma.sale.deleteMany({ where: { storeId: id } }).catch(() => {});
      await prisma.restock.deleteMany({ where: { storeId: id } }).catch(() => {});
      await prisma.store.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('registers two isolated stores', async () => {
    const a = await request(app).post('/api/auth/register').send({
      namaUsaha: `Toko A ${suffix}`,
      email: `a-${suffix}@test.local`,
      password: 'password123',
    });
    expect(a.status).toBe(201);
    tokenA = a.body.accessToken;
    storeAId = a.body.user.storeId;

    const b = await request(app).post('/api/auth/register').send({
      namaUsaha: `Toko B ${suffix}`,
      email: `b-${suffix}@test.local`,
      password: 'password123',
    });
    expect(b.status).toBe(201);
    tokenB = b.body.accessToken;
    storeBId = b.body.user.storeId;
  });

  it('creates product, restocks two batches, and sells FEFO atomically', async () => {
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nama: 'Susu Uji',
        kategori: 'Minuman',
        satuan: 'kotak',
        barcode: `BC${suffix}`,
        hargaJual: 10000,
        minStock: 2,
      });
    expect(prod.status).toBe(201);
    productId = prod.body.product.id;

    // Store B cannot read Store A product
    const forbidden = await request(app)
      .get(`/api/products/${productId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(forbidden.status).toBe(404);

    // Restock later expiry first, then earlier expiry
    const r1 = await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, qty: 5, kodeBatch: 'LATE', expiryDate: '2028-01-01', hargaBeli: 7000 });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, qty: 2, kodeBatch: 'SOON', expiryDate: '2027-01-10', hargaBeli: 6000 });
    expect(r2.status).toBe(201);

    // Sell 3 units: must take 2 from SOON and 1 from LATE
    const sale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ items: [{ productId, qty: 3 }], paymentMethod: 'tunai', paidAmount: 50000 });
    expect(sale.status).toBe(201);
    expect(sale.body.sale.total).toBe(30000);
    expect(sale.body.sale.change).toBe(20000);
    expect(sale.body.sale.totalCost).toBe(19000); // 2*6000 + 1*7000
    expect(sale.body.sale.items).toHaveLength(2);

    const op = await request(app)
      .post('/api/operational-costs')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ kategori: 'Listrik', amount: 3000, tanggal: new Date().toISOString().slice(0, 10) });
    expect(op.status).toBe(201);

    const summary = await request(app)
      .get('/api/finance/summary')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(summary.status).toBe(200);
    expect(summary.body.grossProfit).toBe(11000);
    expect(summary.body.netProfit).toBe(8000);

    const csv = await request(app)
      .get('/api/reports/sales.csv')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
  });
});
