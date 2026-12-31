'use strict';

const ThemePreviewProtocol = require('../../public/js/themePreviewProtocol');

const {
  PREVIEW_MESSAGE_TYPES,
  PREVIEW_MESSAGE_SOURCE,
  isValidPreviewMessage,
  isTrustedPreviewEvent,
  buildMessage,
  generateSessionId,
  isValidMenuSnapshot,
} = ThemePreviewProtocol;

const sessionId = 'preview-session-12345678';
const snapshot = {
  settings: { cafeName: 'Feeling With', language: 'en' },
  categories: [{ id: 'c1', name: 'Coffee' }],
  products: [{ id: 'p1', name: 'Latte', categoryId: 'c1', price: 100 }],
  topSellers: [{ id: 'p1', name: 'Latte', categoryId: 'c1', price: 100 }],
};

describe('themePreviewProtocol: session envelope', () => {
  test('generates unique valid session identifiers', () => {
    const first = generateSessionId();
    const second = generateSessionId();
    expect(ThemePreviewProtocol.isValidSessionId(first)).toBe(true);
    expect(ThemePreviewProtocol.isValidSessionId(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  test('builds a READY message with its session ID and no payload', () => {
    const msg = buildMessage(PREVIEW_MESSAGE_TYPES.READY, undefined, sessionId);
    expect(msg).toEqual({ source: PREVIEW_MESSAGE_SOURCE, type: 'preview:ready', sessionId });
    expect(msg).not.toHaveProperty('payload');
  });

  test('builds a MENU_DATA message with snapshot and session ID', () => {
    const msg = buildMessage(PREVIEW_MESSAGE_TYPES.MENU_DATA, { snapshot }, sessionId);
    expect(isValidPreviewMessage(msg, { expectedSessionId: sessionId, allowedTypes: [PREVIEW_MESSAGE_TYPES.MENU_DATA] })).toBe(true);
  });

  test('rejects missing, malformed, or stale session IDs', () => {
    const message = buildMessage(PREVIEW_MESSAGE_TYPES.READY, undefined, sessionId);
    expect(isValidPreviewMessage({ ...message, sessionId: undefined })).toBe(false);
    expect(isValidPreviewMessage(message, { expectedSessionId: 'preview-session-87654321' })).toBe(false);
    expect(isValidPreviewMessage(message, { expectedSessionId: sessionId })).toBe(true);
  });
});

describe('themePreviewProtocol: public menu snapshot validation', () => {
  test('accepts a complete public-only snapshot', () => {
    expect(isValidMenuSnapshot(snapshot)).toBe(true);
  });

  test('rejects missing arrays, non-object settings, and unknown top-level keys', () => {
    expect(isValidMenuSnapshot({ ...snapshot, products: null })).toBe(false);
    expect(isValidMenuSnapshot({ ...snapshot, settings: [] })).toBe(false);
    expect(isValidMenuSnapshot({ ...snapshot, privateAdminData: { secret: true } })).toBe(false);
  });

  test('rejects excessive collection sizes', () => {
    expect(isValidMenuSnapshot({ ...snapshot, products: Array(5001).fill({}) })).toBe(false);
  });

  test('rejects malformed MENU_DATA protocol payloads', () => {
    const valid = buildMessage(PREVIEW_MESSAGE_TYPES.MENU_DATA, { snapshot }, sessionId);
    expect(isValidPreviewMessage(valid, { expectedSessionId: sessionId })).toBe(true);
    expect(isValidPreviewMessage({ ...valid, payload: { snapshot: { ...snapshot, extra: true } } })).toBe(false);
    expect(isValidPreviewMessage({ ...valid, payload: { snapshot } }, { expectedSessionId: 'other-session-12345678' })).toBe(false);
  });
});

describe('themePreviewProtocol: trusted iframe window messages', () => {
  const expectedSource = { expected: true };
  const expectedSessionId = sessionId;
  const readyMessage = buildMessage(PREVIEW_MESSAGE_TYPES.READY, undefined, expectedSessionId);

  test('accepts exact opaque origin, source, session and allowed direction', () => {
    expect(isTrustedPreviewEvent(
      { origin: 'null', source: expectedSource, data: readyMessage },
      { expectedOrigin: 'null', expectedSource, expectedSessionId, allowedTypes: [PREVIEW_MESSAGE_TYPES.READY], allowOpaqueOrigin: true }
    )).toBe(true);
  });

  test('rejects wrong origin, source, stale session and wrong direction', () => {
    const opts = { expectedOrigin: 'null', expectedSource, expectedSessionId, allowedTypes: [PREVIEW_MESSAGE_TYPES.READY], allowOpaqueOrigin: true };
    expect(isTrustedPreviewEvent({ origin: 'https://example.test', source: expectedSource, data: readyMessage }, opts)).toBe(false);
    expect(isTrustedPreviewEvent({ origin: 'null', source: {}, data: readyMessage }, opts)).toBe(false);
    expect(isTrustedPreviewEvent({ origin: 'null', source: expectedSource, data: buildMessage(PREVIEW_MESSAGE_TYPES.READY, undefined, 'stale-session-12345678') }, opts)).toBe(false);
    expect(isTrustedPreviewEvent({ origin: 'null', source: expectedSource, data: buildMessage(PREVIEW_MESSAGE_TYPES.UPDATE, { config: {} }, expectedSessionId) }, opts)).toBe(false);
  });

  test('rejects garbage and arbitrary origins without throwing', () => {
    expect(isTrustedPreviewEvent(null, { expectedOrigin: 'null', expectedSource, allowOpaqueOrigin: true })).toBe(false);
    expect(isValidPreviewMessage(null)).toBe(false);
    expect(ThemePreviewProtocol.isValidHttpOrigin('null')).toBe(false);
    expect(ThemePreviewProtocol.isValidHttpOrigin('*')).toBe(false);
  });
});
