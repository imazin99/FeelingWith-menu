const request = require('supertest');
const { createApp, connectTestDb, disconnectTestDb, clearCollections, createTestAdmin, listen, closeServer } = require('../helpers/testApp');
const { loginAsAdmin } = require('../helpers/authHelper');
const Category = require('../../src/models/Category');
const Product = require('../../src/models/Product');
const AddOn = require('../../src/models/AddOn');
const Settings = require('../../src/models/Settings');
const Theme = require('../../src/models/Theme');

let app;
let server;
let agent;

beforeAll(async () => {
  await connectTestDb();
  app = createApp();
  ({ server } = await listen(app));
});
beforeEach(async () => {
  agent = request.agent(server);
  const admin = await createTestAdmin();
  await loginAsAdmin(agent, admin);
});
afterEach(async () => { await clearCollections(); });
afterAll(async () => {
  await disconnectTestDb();
  await closeServer(server);
});

describe('Admin backup export', () => {
  test('exports all menu collections and settings but no user credentials', async () => {
    const category = await Category.create({ name: 'Coffee' });
    await Product.create({ name: 'Latte', categoryId: category._id, price: 5000 });
    await AddOn.create({ name: 'Extra shot', price: 1000 });
    await Settings.create({ _id: Settings.SINGLETON_ID, cafeName: 'Feeling With' });
    await Theme.create({ name: 'Winter Theme', slug: 'winter-theme' });

    const response = await agent.get('/api/admin/backup/export?format=json').expect(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['content-disposition']).toMatch(/attachment/);
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body.format).toBe('feeling-with-menu-backup');
    expect(response.body.data.categories).toHaveLength(1);
    expect(response.body.data.products).toHaveLength(1);
    expect(response.body.data.addOns).toHaveLength(1);
    expect(response.body.data.settings.cafeName).toBe('Feeling With');
    expect(response.body.data.themes).toHaveLength(1);
    expect(response.body.data).not.toHaveProperty('users');
    expect(JSON.stringify(response.body.data)).not.toMatch(/passwordHash|tokenVersion|session/i);
  });

  test('exports a products CSV and rejects unknown formats', async () => {
    const csv = await agent.get('/api/admin/backup/export?format=csv').expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('name');
    await agent.get('/api/admin/backup/export?format=xml').expect(400);
  });

  test('applies security headers without breaking the opaque-origin theme preview page', async () => {
    const normalPage = await request(server).get('/').expect(200);
    expect(normalPage.headers['content-security-policy']).toContain("script-src 'self'");
    const previewPage = await request(server).get('/?themePreview=1').expect(200);
    expect(previewPage.headers['content-security-policy']).toBeUndefined();
    expect(previewPage.headers['x-content-type-options']).toBe('nosniff');
    expect(previewPage.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  test('requires an authenticated admin session', async () => {
    await request(server).get('/api/admin/backup/export?format=json').expect(401);
  });
});
