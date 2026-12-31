'use strict';

const env = require('../config/env');

// Keep the policy compatible with the app's same-origin static assets,
// inline style attributes, data-URL image previews and same-origin sandboxed
// theme-preview iframe. The one static JSON-LD block is allowed by its exact
// SHA-256 hash; no other inline scripts or remote script hosts are allowed.
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // The sandboxed theme-preview document intentionally has an opaque
  // origin (`sandbox="allow-scripts"` without `allow-same-origin`). A
  // `'self'` script source can therefore fail to match its own static
  // scripts in browsers. Keep the strict CSP on every normal page, while
  // relying on the preview iframe's sandbox + parent CSP frame-src policy
  // for this one fixed, same-origin preview document.
  const isOpaqueThemePreview = req.path === '/' && req.query.themePreview === '1';
  if (!isOpaqueThemePreview) {
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "script-src 'self' 'sha256-IVnnjCbFoV1ZdlenTun9sE/l5o+tlN/sFazKB9jglB8='",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data: https:",
      "connect-src 'self'",
      "frame-src 'self'",
      "frame-ancestors 'self'",
      "form-action 'self'",
    ].join('; '));
  }
  if (env.nodeEnv === 'production') {
    // Production is deployed behind HTTPS. Browsers ignore HSTS on plain HTTP.
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  next();
}

module.exports = securityHeaders;
