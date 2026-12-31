'use strict';

// Batch 5 — Live Preview: shared messaging protocol between the dashboard
// Theme Editor (parent window, public/js/themeLivePreview.js) and the
// public menu running inside a sandboxed preview iframe (public/js/
// themePreviewReceiver.js).
//
// ---------------------------------------------------------------------
// PROTOCOL (Batch 5 Remediation)
// ---------------------------------------------------------------------
// The preview iframe runs with sandbox="allow-scripts" (no
// allow-same-origin), so it executes in an opaque ("null") origin while
// its document URL origin (window.location.origin) still reflects the
// host origin.
//
//   - Iframe -> Parent (PREVIEW_READY, PREVIEW_ERROR):
//     Sent via window.parent.postMessage(envelope, window.location.origin).
//     PREVIEW_READY transfers MessageChannel.port2 so subsequent parent ->
//     iframe messages travel over a private port bound to this document
//     instance with zero wildcard '*' target origins.
//     On the parent side, window messages are accepted only when
//     event.origin === 'null', event.source === iframe.contentWindow,
//     event.data.sessionId === currentSessionId, and the envelope passes
//     strict shape and direction validation.
//
//   - Parent -> Iframe (MENU_DATA, THEME_UPDATE, PREVIEW_RESET):
//     Sent exclusively over the transferred MessagePort. MENU_DATA contains
//     only the public read-only menu snapshot fetched by the dashboard; the
//     opaque-origin iframe never calls /api/menu/* itself. All messages pass
//     strict shape, direction, and sessionId validation against the receiver.
//
// Every envelope has strictly these keys:
//   {
//     source: 'feeling-with-theme-preview',
//     type: 'preview:ready' | 'preview:menu-data' | 'preview:update' | 'preview:reset' | 'preview:error',
//     sessionId: '<unique per-load/reload identifier>',
//     payload?: { ... }
//   }

const PREVIEW_MESSAGE_SOURCE = 'feeling-with-theme-preview';

const PREVIEW_MESSAGE_TYPES = {
  READY: 'preview:ready',
  UPDATE: 'preview:update',
  RESET: 'preview:reset',
  ERROR: 'preview:error',
  MENU_DATA: 'preview:menu-data',
};

const VALID_TYPES = Object.values(PREVIEW_MESSAGE_TYPES);
const PARENT_TO_IFRAME_TYPES = [PREVIEW_MESSAGE_TYPES.UPDATE, PREVIEW_MESSAGE_TYPES.RESET, PREVIEW_MESSAGE_TYPES.MENU_DATA];
const IFRAME_TO_PARENT_TYPES = [PREVIEW_MESSAGE_TYPES.READY, PREVIEW_MESSAGE_TYPES.ERROR];
const ALLOWED_ENVELOPE_KEYS = ['source', 'type', 'sessionId', 'payload'];
const ALLOWED_UPDATE_PAYLOAD_KEYS = ['config'];
const ALLOWED_ERROR_PAYLOAD_KEYS = ['code', 'message', 'missing', 'recoverable'];
const ALLOWED_MENU_DATA_PAYLOAD_KEYS = ['snapshot'];
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

let fallbackSessionCounter = 0;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidSessionId(value) {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

function generateSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  fallbackSessionCounter += 1;
  return `preview-${Date.now().toString(36)}-${fallbackSessionCounter.toString(36)}`;
}

function isValidHttpOrigin(value) {
  if (typeof value !== 'string' || value.length === 0 || value === 'null' || value === '*') {
    return false;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.origin === value;
  } catch {
    return false;
  }
}

function hasOnlyAllowedKeys(obj, allowedKeys) {
  return Object.keys(obj).every((key) => allowedKeys.includes(key));
}

function isValidMenuSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false;
  const allowedKeys = ['settings', 'categories', 'products', 'topSellers'];
  if (!hasOnlyAllowedKeys(snapshot, allowedKeys)) return false;
  if (!isPlainObject(snapshot.settings)) return false;
  if (!Array.isArray(snapshot.categories) || snapshot.categories.length > 500) return false;
  if (!Array.isArray(snapshot.products) || snapshot.products.length > 5000) return false;
  if (!Array.isArray(snapshot.topSellers) || snapshot.topSellers.length > 500) return false;
  try {
    if (JSON.stringify(snapshot).length > 5 * 1024 * 1024) return false;
  } catch {
    return false;
  }
  return true;
}

function isValidErrorPayload(payload) {
  if (!isPlainObject(payload)) return false;
  if (!hasOnlyAllowedKeys(payload, ALLOWED_ERROR_PAYLOAD_KEYS)) return false;
  if (typeof payload.message !== 'string' || payload.message.trim().length === 0) return false;
  if (payload.code !== undefined && (typeof payload.code !== 'string' || payload.code.trim().length === 0)) {
    return false;
  }
  if (
    payload.missing !== undefined &&
    (!Array.isArray(payload.missing) || !payload.missing.every((item) => typeof item === 'string'))
  ) {
    return false;
  }
  if (payload.recoverable !== undefined && typeof payload.recoverable !== 'boolean') {
    return false;
  }
  return true;
}

// Strict envelope validation of `event.data`. Optionally enforces an
// expected session ID and allowed directional message types.
function isValidPreviewMessage(data, options) {
  if (!isPlainObject(data)) return false;
  if (!hasOnlyAllowedKeys(data, ALLOWED_ENVELOPE_KEYS)) return false;
  if (data.source !== PREVIEW_MESSAGE_SOURCE) return false;
  if (typeof data.type !== 'string' || !VALID_TYPES.includes(data.type)) return false;
  if (!isValidSessionId(data.sessionId)) return false;

  const opts = options && typeof options === 'object' ? options : {};
  if (Array.isArray(opts.allowedTypes) && !opts.allowedTypes.includes(data.type)) {
    return false;
  }
  if (opts.expectedSessionId !== undefined) {
    if (!isValidSessionId(opts.expectedSessionId) || data.sessionId !== opts.expectedSessionId) {
      return false;
    }
  }

  if (data.type === PREVIEW_MESSAGE_TYPES.READY || data.type === PREVIEW_MESSAGE_TYPES.RESET) {
    return data.payload === undefined;
  }

  if (data.type === PREVIEW_MESSAGE_TYPES.MENU_DATA) {
    if (!isPlainObject(data.payload)) return false;
    if (!hasOnlyAllowedKeys(data.payload, ALLOWED_MENU_DATA_PAYLOAD_KEYS)) return false;
    return isValidMenuSnapshot(data.payload.snapshot);
  }

  if (data.type === PREVIEW_MESSAGE_TYPES.UPDATE) {
    if (!isPlainObject(data.payload)) return false;
    if (!hasOnlyAllowedKeys(data.payload, ALLOWED_UPDATE_PAYLOAD_KEYS)) return false;
    return isPlainObject(data.payload.config);
  }

  if (data.type === PREVIEW_MESSAGE_TYPES.ERROR) {
    return isValidErrorPayload(data.payload);
  }

  return false;
}

// Full trust decision for a window MessageEvent.
// By default, opaque ('null') origins are rejected. Pass
// `allowOpaqueOrigin: true` only when receiving directly from a known
// sandbox="allow-scripts" iframe whose exact `event.source` window
// reference and per-generation `expectedSessionId` are strictly verified.
function isTrustedPreviewEvent(event, options) {
  if (!event || typeof event !== 'object') return false;
  if (!options || typeof options !== 'object') return false;

  const {
    expectedOrigin,
    expectedSource,
    expectedSessionId,
    allowedTypes,
    allowOpaqueOrigin = false,
  } = options;

  if (!expectedSource || event.source !== expectedSource) return false;

  if (allowOpaqueOrigin === true) {
    if (expectedOrigin !== 'null' || event.origin !== 'null') return false;
  } else {
    if (!isValidHttpOrigin(expectedOrigin) || event.origin !== expectedOrigin) return false;
  }

  return isValidPreviewMessage(event.data, { expectedSessionId, allowedTypes });
}

function buildMessage(type, payload, sessionId) {
  const message = {
    source: PREVIEW_MESSAGE_SOURCE,
    type,
    sessionId,
  };
  if (payload !== undefined) {
    message.payload = payload;
  }
  return message;
}

const ThemePreviewProtocol = {
  PREVIEW_MESSAGE_SOURCE,
  PREVIEW_MESSAGE_TYPES,
  PARENT_TO_IFRAME_TYPES,
  IFRAME_TO_PARENT_TYPES,
  isValidSessionId,
  isValidMenuSnapshot,
  generateSessionId,
  isValidHttpOrigin,
  isValidPreviewMessage,
  isTrustedPreviewEvent,
  buildMessage,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ThemePreviewProtocol;
} else {
  window.ThemePreviewProtocol = ThemePreviewProtocol;
}