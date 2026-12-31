'use strict';

// Batch 5 — Live Preview: receiver running inside the sandboxed preview
// iframe (public/index.html) only when embedded with ?themePreview=1 and
// a valid ?previewSession=<id> query parameter.
(function () {
  const FALLBACK_MESSAGE_SOURCE = 'feeling-with-theme-preview';
  const FALLBACK_ERROR_TYPE = 'preview:error';
  const FALLBACK_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
  const MAX_AUTO_RETRIES = 3;
  const AUTO_RETRY_DELAY_MS = 150;

  const params = new URLSearchParams(window.location.search);
  const isEmbedded = window.self !== window.top;
  const hasPreviewFlag = params.get('themePreview') === '1';
  const sessionId = params.get('previewSession');
  const expectedOrigin = window.location.origin;

  function hasValidSessionFormat(value) {
    if (window.ThemePreviewProtocol && typeof window.ThemePreviewProtocol.isValidSessionId === 'function') {
      return window.ThemePreviewProtocol.isValidSessionId(value);
    }
    return typeof value === 'string' && FALLBACK_SESSION_ID_PATTERN.test(value);
  }

  function hasValidHttpOrigin(value) {
    if (window.ThemePreviewProtocol && typeof window.ThemePreviewProtocol.isValidHttpOrigin === 'function') {
      return window.ThemePreviewProtocol.isValidHttpOrigin(value);
    }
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

  if (!isEmbedded || !hasPreviewFlag || !hasValidHttpOrigin(expectedOrigin) || !hasValidSessionFormat(sessionId)) {
    return;
  }

  // Read by menu.js so the preview skips fetching the live active theme.
  window.__THEME_PREVIEW_MODE__ = true;

  let initialized = false;
  let previewPort = null;
  let portMessageHandler = null;
  let domReadyHandler = null;
  let windowLoadRetryHandler = null;
  let pageHideHandler = null;
  let beforeUnloadHandler = null;
  let retryTimerHandle = null;
  let retryCount = 0;
  let resolveMenuData = null;
  let rejectMenuData = null;
  window.__themePreviewMenuDataPromise = new Promise((resolve, reject) => {
    resolveMenuData = resolve;
    rejectMenuData = reject;
  });

  function buildErrorEnvelope(code, message, extra) {
    const payload = { code, message };
    if (extra && Array.isArray(extra.missing)) {
      payload.missing = extra.missing;
    }
    if (extra && typeof extra.recoverable === 'boolean') {
      payload.recoverable = extra.recoverable;
    }
    if (
      window.ThemePreviewProtocol &&
      typeof window.ThemePreviewProtocol.buildMessage === 'function' &&
      window.ThemePreviewProtocol.PREVIEW_MESSAGE_TYPES
    ) {
      return window.ThemePreviewProtocol.buildMessage(
        window.ThemePreviewProtocol.PREVIEW_MESSAGE_TYPES.ERROR,
        payload,
        sessionId
      );
    }
    return {
      source: FALLBACK_MESSAGE_SOURCE,
      type: FALLBACK_ERROR_TYPE,
      sessionId,
      payload,
    };
  }

  function postErrorToParent(code, message, extra) {
    try {
      window.parent.postMessage(buildErrorEnvelope(code, message, extra), expectedOrigin);
    } catch {
      // Reporting an error must never throw out of the receiver.
    }
  }

  function getMissingDependencies() {
    const missing = [];
    const protocol = window.ThemePreviewProtocol;
    if (
      !protocol ||
      typeof protocol.buildMessage !== 'function' ||
      typeof protocol.isValidPreviewMessage !== 'function' ||
      typeof protocol.isValidSessionId !== 'function' ||
      !protocol.PREVIEW_MESSAGE_TYPES ||
      !protocol.PREVIEW_MESSAGE_SOURCE ||
      !Array.isArray(protocol.PARENT_TO_IFRAME_TYPES)
    ) {
      missing.push('ThemePreviewProtocol');
    }

    const engine = window.ThemeEngine;
    if (!engine || typeof engine.applyTheme !== 'function' || typeof engine.clearTheme !== 'function') {
      missing.push('ThemeEngine');
    }

    const validation = window.ThemeValidation;
    if (!validation || typeof validation.sanitizeThemeConfig !== 'function') {
      missing.push('ThemeValidation');
    }

    if (typeof MessageChannel !== 'function') {
      missing.push('MessageChannel');
    }

    return missing;
  }

  function clearRetryTimer() {
    if (retryTimerHandle !== null) {
      window.clearTimeout(retryTimerHandle);
      retryTimerHandle = null;
    }
  }

  function removeWindowLoadRetryListener() {
    if (windowLoadRetryHandler) {
      window.removeEventListener('load', windowLoadRetryHandler);
      windowLoadRetryHandler = null;
    }
  }

  function removeDomReadyListener() {
    if (domReadyHandler) {
      document.removeEventListener('DOMContentLoaded', domReadyHandler);
      domReadyHandler = null;
    }
  }

  function ensureLifecycleListeners() {
    if (!pageHideHandler) {
      pageHideHandler = () => {
        teardown();
      };
      window.addEventListener('pagehide', pageHideHandler);
    }
    if (!beforeUnloadHandler) {
      beforeUnloadHandler = () => {
        teardown();
      };
      window.addEventListener('beforeunload', beforeUnloadHandler);
    }
  }

  function removeLifecycleListeners() {
    if (pageHideHandler) {
      window.removeEventListener('pagehide', pageHideHandler);
      pageHideHandler = null;
    }
    if (beforeUnloadHandler) {
      window.removeEventListener('beforeunload', beforeUnloadHandler);
      beforeUnloadHandler = null;
    }
  }

  function closePreviewPort() {
    if (previewPort) {
      if (portMessageHandler) {
        previewPort.removeEventListener('message', portMessageHandler);
      }
      try {
        previewPort.close();
      } catch {
        // Closing a port during teardown must never throw.
      }
      previewPort = null;
    }
    portMessageHandler = null;
  }

  function teardown() {
    clearRetryTimer();
    removeWindowLoadRetryListener();
    removeDomReadyListener();
    removeLifecycleListeners();
    closePreviewPort();
    initialized = false;
    window.__themePreviewReceiverInstalled = false;
    if (typeof rejectMenuData === 'function') {
      rejectMenuData(new Error('Live preview session ended before menu data arrived.'));
      resolveMenuData = null;
      rejectMenuData = null;
    }
    retryCount = 0;

    if (window.ThemeEngine && typeof window.ThemeEngine.clearTheme === 'function') {
      try {
        window.ThemeEngine.clearTheme();
      } catch {
        // Cleanup must never throw.
      }
    }
  }

  function scheduleRetry() {
    if (initialized || retryCount >= MAX_AUTO_RETRIES) {
      return;
    }
    retryCount += 1;
    clearRetryTimer();
    retryTimerHandle = window.setTimeout(() => {
      retryTimerHandle = null;
      install();
    }, AUTO_RETRY_DELAY_MS);

    if (document.readyState !== 'complete' && !windowLoadRetryHandler) {
      windowLoadRetryHandler = () => {
        removeWindowLoadRetryListener();
        install();
      };
      window.addEventListener('load', windowLoadRetryHandler);
    }
  }

  function handlePortMessage(event) {
    if (!initialized || !window.ThemePreviewProtocol || !window.ThemeEngine) return;
    const protocol = window.ThemePreviewProtocol;
    const valid = protocol.isValidPreviewMessage(event && event.data, {
      expectedSessionId: sessionId,
      allowedTypes: protocol.PARENT_TO_IFRAME_TYPES,
    });
    if (!valid) return;

    const { type, payload } = event.data;

    if (type === protocol.PREVIEW_MESSAGE_TYPES.MENU_DATA) {
      if (typeof resolveMenuData === 'function') {
        resolveMenuData(payload.snapshot);
        resolveMenuData = null;
        rejectMenuData = null;
      }
      return;
    }

    if (type === protocol.PREVIEW_MESSAGE_TYPES.UPDATE) {
      try {
        window.ThemeEngine.applyTheme({ name: 'Live Preview', config: payload.config });
      } catch (err) {
        try {
          window.ThemeEngine.clearTheme();
        } catch {
          // Preserve reporting of the original apply failure.
        }
        postErrorToParent(
          'THEME_APPLY_FAILED',
          (err && err.message) || 'Unknown error while applying preview theme.',
          { recoverable: true }
        );
      }
      return;
    }

    if (type === protocol.PREVIEW_MESSAGE_TYPES.RESET) {
      try {
        window.ThemeEngine.clearTheme();
      } catch (err) {
        postErrorToParent(
          'THEME_RESET_FAILED',
          (err && err.message) || 'Unknown error while resetting preview theme.',
          { recoverable: true }
        );
      }
    }
  }

  function install() {
    if (initialized) return true;

    clearRetryTimer();
    ensureLifecycleListeners();

    const missing = getMissingDependencies();
    if (missing.length > 0) {
      const canRetry = retryCount < MAX_AUTO_RETRIES;
      const errorMessage = `Theme preview receiver failed to initialize. Missing dependencies: ${missing.join(', ')}.`;
      // eslint-disable-next-line no-console
      console.error(errorMessage);
      postErrorToParent('RECEIVER_INIT_FAILED', errorMessage, {
        missing,
        recoverable: canRetry,
      });
      if (canRetry) {
        scheduleRetry();
      }
      return false;
    }

    const protocol = window.ThemePreviewProtocol;
    let channel = null;

    try {
      channel = new MessageChannel();
      previewPort = channel.port1;
      portMessageHandler = handlePortMessage;
      previewPort.addEventListener('message', portMessageHandler);
      if (typeof previewPort.start === 'function') {
        previewPort.start();
      }

      // Only flip initialized flags after dependencies are verified and
      // the message channel listener is fully attached.
      removeDomReadyListener();
      removeWindowLoadRetryListener();
      retryCount = 0;
      initialized = true;
      window.__themePreviewReceiverInstalled = true;

      window.parent.postMessage(
        protocol.buildMessage(protocol.PREVIEW_MESSAGE_TYPES.READY, undefined, sessionId),
        expectedOrigin,
        [channel.port2]
      );
      return true;
    } catch (err) {
      if (channel && channel.port2) {
        try {
          channel.port2.close();
        } catch {
          // Ignore close errors on failed transfer.
        }
      }
      teardown();
      ensureLifecycleListeners();
      postErrorToParent(
        'READY_HANDSHAKE_FAILED',
        (err && err.message) || 'Failed to complete preview ready handshake.',
        { recoverable: true }
      );
      return false;
    }
  }

  function retryInit() {
    clearRetryTimer();
    retryCount = 0;
    return install();
  }

  window.ThemePreviewReceiver = {
    init: install,
    retry: retryInit,
    teardown,
  };

  if (document.readyState === 'loading') {
    domReadyHandler = () => {
      removeDomReadyListener();
      install();
    };
    document.addEventListener('DOMContentLoaded', domReadyHandler);
  } else {
    install();
  }
})();