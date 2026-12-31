'use strict';

const Category = require('../models/Category');
const Product = require('../models/Product');
const AddOn = require('../models/AddOn');
const Settings = require('../models/Settings');
const Theme = require('../models/Theme');
const asyncHandler = require('../utils/asyncHandler');

function csvCell(value) {
  let text = value === undefined || value === null ? '' : String(value);
  // Prevent spreadsheet formula execution when an exported cell is opened.
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const exportBackup = asyncHandler(async (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  if (format === 'csv') {
    const products = await Product.find({}).sort({ name: 1 }).lean();
    const headers = ['name', 'description', 'categoryId', 'pricePiastres', 'variants', 'isVisible', 'isAvailable', 'isArchived', 'isTopSeller', 'displayOrder', 'topSellerOrder', 'imageUrl'];
    const rows = products.map((product) => headers.map((key) => {
      if (key === 'variants') return csvCell(JSON.stringify(product.variants || []));
      if (key === 'categoryId') return csvCell(product.categoryId ? String(product.categoryId) : '');
      return csvCell(product[key]);
    }).join(','));
    const csv = `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="feeling-with-products-${stamp}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(csv);
  }

  if (format !== 'json') {
    return res.status(400).json({ error: { message: 'Unsupported export format. Use json or csv.' } });
  }

  const [categories, products, addOns, settings, themes] = await Promise.all([
    Category.find({}).sort({ displayOrder: 1, _id: 1 }).lean(),
    Product.find({}).sort({ displayOrder: 1, _id: 1 }).lean(),
    AddOn.find({}).sort({ name: 1, _id: 1 }).lean(),
    Settings.findById(Settings.SINGLETON_ID).lean(),
    Theme.find({}).sort({ createdAt: 1, _id: 1 }).lean(),
  ]);

  const backup = {
    format: 'feeling-with-menu-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    notes: [
      'Data-only backup. Uploaded image binaries are not included; image URLs and storage references are preserved.',
      'Admin user accounts, password hashes, session tokens and environment secrets are intentionally excluded.',
      'This export is not an automatic restore/import file. Review before using it for manual recovery.',
    ],
    data: { categories, products, addOns, settings: settings || null, themes },
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="feeling-with-menu-backup-${stamp}.json"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(JSON.stringify(backup, null, 2));
});

module.exports = { exportBackup, csvCell };
