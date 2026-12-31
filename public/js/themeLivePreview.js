'use strict';

// Batch 5 — Live Preview: dashboard (parent-window) controller.
// Enforces sandbox="allow-scripts" (without allow-same-origin), assigns a
// unique previewSession ID on every load/reload, verifies opaque origin
// ('null') + exact event.source + sessionId + protocol envelope on
// inbound window messages, and sends outbound THEME_UPDATE/PREVIEW_RESET
// messages exclusively over the MessagePort transferred during
// PREVIEW_READY (no wildcard '*' target origins).
(function () {
  const READY_TIMEOUT_MS = 6000;
  const MENU_SNAPSHOT_TIMEOUT_MS = 10000;
  const SEND_DEBOUNCE_MS = 200;
  const DEFAULT_PREVIEW_URL = '/?themePreview=1';
  const SANDBOX_POLICY = 'allow-scripts';

  function createThemeLivePreview({ iframe, previewUrl, getMenuSnapshot, onReady, onError }) {
    if (!iframe) {
      throw new Error('ThemeLivePreview.create requires an iframe element.');
    }

    let onReadyCallback = typeof onReady === 'function' ? onReady : null;
    let onErrorCallback = typeof onError === 'function' ? onError : null;
    let ready = false;
    let destroyed = false;
    let currentGeneration = 0;
    let currentSessionId = null;
    let activePort = null;
    let readyTimeoutHandle = null;
    let menuSnapshotTimeoutHandle = null;
    let debounceHandle = null;
    let reloadTimeoutHandle = null;
    let pendingConfig = null;
    let menuSnapshotPromise = null;

    function createNoopController() {
      return {
        sendUpdate: () => {},
        reset: () => {},
        reload: () => {},
        destroy: () => {},
      };
    }

    function reportError(message, details) {
      if (destroyed || !onErrorCallback) return;
      onErrorCallback(message, details || null);
    }

    if (!window.ThemePreviewProtocol) {
      reportError('The live preview protocol script failed to load.', {
        code: 'MISSING_PROTOCOL',
        message: 'The live preview protocol script failed to load.',
        missing: ['ThemePreviewProtocol'],
        recoverable: false,
      });
      return createNoopController();
    }

    const protocol = window.ThemePreviewProtocol;

    // Enforce sandbox without allow-same-origin regardless of caller setup.
    iframe.setAttribute('sandbox', SANDBOX_POLICY);

    function resolveBasePreviewUrl() {
      if (typeof previewUrl === 'string' && previewUrl.trim().length > 0) {
        return previewUrl.trim();
      }
      const attrSrc = typeof iframe.getAttribute === 'function' ? iframe.getAttribute('src') : '';
      if (typeof attrSrc === 'string' && attrSrc.trim().length > 0 && attrSrc.trim() !== 'about:blank') {
        return attrSrc.trim();
      }
      return DEFAULT_PREVIEW_URL;
    }

    function buildSessionPreviewUrl(sessionId) {
      const resolved = new URL(resolveBasePreviewUrl(), window.location.origin);
      if (resolved.origin !== window.location.origin) {
        throw new Error('Preview iframe URL must be same-origin.');
      }
      resolved.searchParams.set('themePreview', '1');
      resolved.searchParams.set('previewSession', sessionId);
      return resolved.toString();
    }

    function nextUniqueSessionId(previousSessionId) {
      let candidate = protocol.generateSessionId();
      while (candidate === previousSessionId) {
        candidate = protocol.generateSessionId();
      }
      return candidate;
    }

    function clearReadyTimeout() {
      if (readyTimeoutHandle !== null) {
        window.clearTimeout(readyTimeoutHandle);
        readyTimeoutHandle = null;
      }
    }

    function clearMenuSnapshotTimeout() {
      if (menuSnapshotTimeoutHandle !== null) {
        window.clearTimeout(menuSnapshotTimeoutHandle);
        menuSnapshotTimeoutHandle = null;
      }
    }

    function clearDebounceTimeout() {
      if (debounceHandle !== null) {
        window.clearTimeout(debounceHandle);
        debounceHandle = null;
      }
    }

    function clearReloadTimeout() {
      if (reloadTimeoutHandle !== null) {
        window.clearTimeout(reloadTimeoutHandle);
        reloadTimeoutHandle = null;
      }
    }

    function closeActivePort() {
      if (activePort) {
        try {
          activePort.close();
        } catch {
          // Closing a port during teardown must never throw.
        }
        activePort = null;
      }
    }

    function armReadyTimeout(expectedGeneration, expectedSessionId) {
      clearReadyTimeout();
      readyTimeoutHandle = window.setTimeout(() => {
        readyTimeoutHandle = null;
        if (destroyed || ready) return;
        if (expectedGeneration !== currentGeneration || expectedSessionId !== currentSessionId) {
          return;
        }
        const message = 'The live preview did not finish loading in time.';
        reportError(message, {
          code: 'PREVIEW_READY_TIMEOUT',
          message,
          recoverable: true,
        });
      }, READY_TIMEOUT_MS);
    }

    function postNow(type, payload) {
      if (destroyed || !activePort || !currentSessionId) return;
      try {
        activePort.postMessage(protocol.buildMessage(type, payload, currentSessionId));
      } catch {
        // A postMessage failure must never break the dashboard.
      }
    }

    function navigateToCurrentSession(expectedGeneration, targetUrl) {
      if (destroyed || expectedGeneration !== currentGeneration) return;
      iframe.setAttribute('sandbox', SANDBOX_POLICY);
      iframe.src = targetUrl;
    }

    function startSession({ useDeferredNavigation }) {
      clearReadyTimeout();
      clearMenuSnapshotTimeout();
      clearDebounceTimeout();
      clearReloadTimeout();
      closeActivePort();

      ready = false;
      currentGeneration += 1;
      currentSessionId = nextUniqueSessionId(currentSessionId);

      const sessionGeneration = currentGeneration;
      const sessionId = currentSessionId;
      let targetUrl;
      try {
        targetUrl = buildSessionPreviewUrl(sessionId);
      } catch (err) {
        const message = (err && err.message) || 'Invalid live preview URL.';
        reportError(message, {
          code: 'INVALID_PREVIEW_URL',
          message,
          recoverable: false,
        });
        return;
      }

      armReadyTimeout(sessionGeneration, sessionId);

      if (useDeferredNavigation) {
        try {
          iframe.src = 'about:blank';
        } catch {
          // Ignore navigation errors on detached or stubbed iframes.
        }
        reloadTimeoutHandle = window.setTimeout(() => {
          reloadTimeoutHandle = null;
          navigateToCurrentSession(sessionGeneration, targetUrl);
        }, 0);
      } else {
        navigateToCurrentSession(sessionGeneration, targetUrl);
      }
    }

    async function messageHandler(event) {
      if (destroyed || !currentSessionId || !iframe.contentWindow) return;

      // With sandbox="allow-scripts" and no allow-same-origin, messages
      // sent from this iframe always serialize event.origin as 'null'.
      // Trust is strictly pinned to event.origin === 'null', exact
      // event.source === iframe.contentWindow, currentSessionId, and the
      // iframe -> parent protocol envelope allow-list.
      const trusted = protocol.isTrustedPreviewEvent(event, {
        expectedOrigin: 'null',
        expectedSource: iframe.contentWindow,
        expectedSessionId: currentSessionId,
        allowedTypes: protocol.IFRAME_TO_PARENT_TYPES,
        allowOpaqueOrigin: true,
      });

      if (!trusted) return;

      const { type, payload } = event.data;

      if (type === protocol.PREVIEW_MESSAGE_TYPES.READY) {
        if (ready) return;
        const transferredPort = event.ports && event.ports[0];
        if (!transferredPort || typeof transferredPort.postMessage !== 'function') {
          return;
        }
        closeActivePort();
        activePort = transferredPort;
        ready = true;
        clearReadyTimeout();

        // The sandboxed iframe has an opaque origin and must never fetch
        // public menu APIs itself. The trusted dashboard fetches only the
        // public read-only snapshot and transfers it through this private port.
        const portForGeneration = activePort;
        const sessionForGeneration = currentSessionId;
        const generationForReady = currentGeneration;
        try {
          if (typeof getMenuSnapshot !== 'function') {
            throw new Error('Public menu snapshot provider is unavailable.');
          }
          menuSnapshotTimeoutHandle = window.setTimeout(() => {
            menuSnapshotTimeoutHandle = null;
            if (destroyed || activePort !== portForGeneration || currentGeneration !== generationForReady) return;
            ready = false;
            closeActivePort();
            const message = 'The public menu snapshot did not load in time.';
            reportError(message, { code: 'PREVIEW_MENU_DATA_TIMEOUT', message, recoverable: true });
          }, MENU_SNAPSHOT_TIMEOUT_MS);
          menuSnapshotPromise = Promise.resolve().then(() => getMenuSnapshot());
          const snapshot = await menuSnapshotPromise;
          clearMenuSnapshotTimeout();
          if (
            destroyed || !ready || activePort !== portForGeneration ||
            currentSessionId !== sessionForGeneration || currentGeneration !== generationForReady
          ) return;
          if (!protocol.isValidMenuSnapshot(snapshot)) {
            throw new Error('The public menu snapshot has an invalid shape.');
          }
          portForGeneration.postMessage(protocol.buildMessage(
            protocol.PREVIEW_MESSAGE_TYPES.MENU_DATA,
            { snapshot },
            sessionForGeneration
          ));
          if (onReadyCallback) onReadyCallback();
          if (!destroyed && ready && pendingConfig !== null) {
            const configToSend = pendingConfig;
            pendingConfig = null;
            postNow(protocol.PREVIEW_MESSAGE_TYPES.UPDATE, { config: configToSend });
          }
        } catch (err) {
          if (destroyed || activePort !== portForGeneration || currentGeneration !== generationForReady) return;
          clearMenuSnapshotTimeout();
          ready = false;
          closeActivePort();
          const message = (err && err.message) || 'Could not load public menu data for the preview.';
          reportError(message, { code: 'PREVIEW_MENU_DATA_FAILED', message, recoverable: true });
        }
        return;
      }

      if (type === protocol.PREVIEW_MESSAGE_TYPES.ERROR) {
        if (!ready) {
          clearReadyTimeout();
        }
        const message = (payload && payload.message) || 'The live preview reported an unexpected error.';
        reportError(message, payload || null);
      }
    }

    function sendUpdate(config) {
      if (destroyed) return;
      if (!ready) {
        pendingConfig = config;
        return;
      }
      clearDebounceTimeout();
      const scheduledGeneration = currentGeneration;
      const scheduledSessionId = currentSessionId;
      debounceHandle = window.setTimeout(() => {
        debounceHandle = null;
        if (destroyed || !ready) return;
        if (scheduledGeneration !== currentGeneration || scheduledSessionId !== currentSessionId) {
          return;
        }
        postNow(protocol.PREVIEW_MESSAGE_TYPES.UPDATE, { config });
      }, SEND_DEBOUNCE_MS);
    }

    function reset() {
      pendingConfig = null;
      clearDebounceTimeout();
      if (destroyed || !ready) return;
      postNow(protocol.PREVIEW_MESSAGE_TYPES.RESET);
    }

    function reload(latestConfig) {
      if (destroyed) return;
      if (latestConfig !== undefined) {
        pendingConfig = latestConfig;
      }
      startSession({ useDeferredNavigation: true });
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      ready = false;
      currentGeneration += 1;
      currentSessionId = null;
      pendingConfig = null;
      clearReadyTimeout();
      clearMenuSnapshotTimeout();
      clearDebounceTimeout();
      clearReloadTimeout();
      closeActivePort();
      window.removeEventListener('message', messageHandler);
      onReadyCallback = null;
      onErrorCallback = null;
      try {
        iframe.src = 'about:blank';
      } catch {
        // Ignore teardown navigation errors on detached or stubbed iframes.
      }
    }

    window.addEventListener('message', messageHandler);
    startSession({ useDeferredNavigation: false });

    return { sendUpdate, reset, reload, destroy };
  }

  window.ThemeLivePreview = { create: createThemeLivePreview };
})();