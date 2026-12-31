const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

describe('public SEO metadata and assets', () => {
  const html = read('public/index.html');

  test('public menu declares canonical, description, robots, Open Graph and Twitter metadata', () => {
    expect(html).toContain('<title>Feeling With | Café Menu</title>');
    expect(html).toContain('name="description"');
    expect(html).toContain('name="robots" content="index, follow, max-image-preview:large"');
    expect(html).toContain('rel="canonical" href="https://feeling-with-menu.vercel.app/"');
    expect(html).toContain('property="og:type" content="website"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });

  test('JSON-LD is allowed by the existing strict script CSP using an exact content hash', () => {
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    expect(() => JSON.parse(match[1])).not.toThrow();
    const digest = crypto.createHash('sha256').update(match[1]).digest('base64');
    const middleware = read('src/middleware/securityHeaders.js');
    expect(middleware).toContain(`'sha256-${digest}'`);
  });

  test('robots and sitemap expose only the public menu URL', () => {
    const robots = read('public/robots.txt');
    const sitemap = read('public/sitemap.xml');
    expect(robots).toContain('Disallow: /admin');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Sitemap: https://feeling-with-menu.vercel.app/sitemap.xml');
    expect(sitemap).toContain('<loc>https://feeling-with-menu.vercel.app/</loc>');
    expect(sitemap).not.toContain('/admin');
  });

  test('admin pages are marked noindex and all page shells reference the favicon', () => {
    for (const file of ['public/index.html', 'public/dashboard.html', 'public/login.html']) {
      const page = read(file);
      expect(page).toContain('/images/favicon.svg');
      expect(page).toContain('/favicon.ico');
    }
    expect(read('public/dashboard.html')).toContain('name="robots" content="noindex, nofollow"');
    expect(read('public/login.html')).toContain('name="robots" content="noindex, nofollow"');
  });

  test('favicon and Open Graph image files exist with expected dimensions', () => {
    for (const file of [
      'public/favicon.ico',
      'public/images/favicon.svg',
      'public/images/favicon-16.png',
      'public/images/favicon-32.png',
      'public/images/apple-touch-icon.png',
      'public/images/feeling-with-og.png',
    ]) {
      expect(fs.existsSync(path.join(root, file))).toBe(true);
    }
    const png = fs.readFileSync(path.join(root, 'public/images/feeling-with-og.png'));
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });
});
