(() => {
  const VERSION = '0.1.0';
  const COLLECTOR = 'http://127.0.0.1:58732';
  const MAX_TEXT = 300;
  const MAX_ATTR = 500;
  const MAX_MUTATIONS_PER_BATCH = 250;
  const MASK_INPUT_VALUES = true;

  if (window.__manualElementTracker && window.__manualElementTracker.version === VERSION) {
    window.__manualElementTracker.captureSnapshot('reinjected');
    return;
  }

  const state = {
    recording: false,
    observer: null,
    pendingMutations: [],
    flushTimer: null,
    lastUrl: location.href,
    routeTimer: null,
  };

  function now() {
    return new Date().toISOString();
  }

  function eventId(prefix) {
    if (crypto && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function truncate(value, max = MAX_TEXT) {
    if (value === null || value === undefined) return null;
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    return `${text.slice(0, max)}...`;
  }

  function isSensitiveName(name) {
    return /password|passwd|pwd|token|secret|cookie|authorization|auth|csrf|session/i.test(name || '');
  }

  function maskedValue(name, value, inputType = '') {
    if (value === null || value === undefined) return null;
    if (isSensitiveName(name) || /password/i.test(inputType)) return '[masked-sensitive]';
    if (MASK_INPUT_VALUES && /^(input|textarea|select)$/i.test(name || '')) return '[masked-input]';
    return truncate(value, MAX_ATTR);
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(value);
    }
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
  }

  function cssPath(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return null;
    if (element.id) {
      const idSelector = `#${cssEscape(element.id)}`;
      try {
        if (document.querySelectorAll(idSelector).length === 1) return idSelector;
      } catch (error) {
        // Fall through to structural selector.
      }
    }

    const parts = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.documentElement) {
      const tag = current.localName || current.tagName.toLowerCase();
      let index = 1;
      let sibling = current;
      while ((sibling = sibling.previousElementSibling)) {
        if ((sibling.localName || sibling.tagName.toLowerCase()) === tag) index += 1;
      }
      parts.unshift(`${tag}:nth-of-type(${index})`);
      current = current.parentElement || current.getRootNode().host;
    }
    return parts.length ? `html > ${parts.join(' > ')}` : 'html';
  }

  function xpath(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return null;
    const parts = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      const tag = current.localName || current.tagName.toLowerCase();
      let index = 1;
      let sibling = current.previousElementSibling;
      while (sibling) {
        if ((sibling.localName || sibling.tagName.toLowerCase()) === tag) index += 1;
        sibling = sibling.previousElementSibling;
      }
      parts.unshift(`${tag}[${index}]`);
      current = current.parentElement || current.getRootNode().host;
    }
    return `/${parts.join('/')}`;
  }

  function directText(element) {
    const text = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join(' ');
    return truncate(text || element.getAttribute('aria-label') || element.getAttribute('title') || '');
  }

  function elementRect(element) {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      top: Math.round(rect.top),
      left: Math.round(rect.left),
      bottom: Math.round(rect.bottom),
      right: Math.round(rect.right),
    };
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity || '1') > 0;
  }

  function isInteractive(element) {
    const tag = element.localName || '';
    const role = element.getAttribute('role') || '';
    const interactiveTags = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'label', 'option']);
    if (interactiveTags.has(tag)) return true;
    if (/button|link|menuitem|tab|checkbox|radio|switch|textbox|combobox|option/i.test(role)) return true;
    if (element.hasAttribute('onclick')) return true;
    if (element.tabIndex >= 0) return true;
    return getComputedStyle(element).cursor === 'pointer';
  }

  function attributesOf(element) {
    const inputType = element.getAttribute('type') || '';
    const attrs = {};
    for (const attr of Array.from(element.attributes || [])) {
      attrs[attr.name] = isSensitiveName(attr.name)
        ? '[masked-sensitive]'
        : truncate(attr.value, MAX_ATTR);
    }

    if (/^(input|textarea|select)$/i.test(element.localName || '')) {
      attrs.value = maskedValue(element.localName, element.value, inputType);
      if ('checked' in element) attrs.checked = Boolean(element.checked);
      if ('selectedIndex' in element) attrs.selectedIndex = element.selectedIndex;
    }

    return attrs;
  }

  function summarizeElement(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = (element.localName || element.tagName || '').toLowerCase();
    return {
      tag,
      id: element.id || null,
      className: truncate(element.className && typeof element.className === 'string' ? element.className : ''),
      role: element.getAttribute('role') || null,
      name: element.getAttribute('name') || null,
      type: element.getAttribute('type') || null,
      text: directText(element),
      ariaLabel: element.getAttribute('aria-label') || null,
      href: element.href || element.getAttribute('href') || null,
      src: element.currentSrc || element.src || element.getAttribute('src') || null,
      selector: cssPath(element),
      xpath: xpath(element),
      visible: isVisible(element),
      interactive: isInteractive(element),
      rect: elementRect(element),
      attrs: attributesOf(element),
    };
  }

  function summarizeNode(node) {
    if (!node) return null;
    if (node.nodeType === Node.TEXT_NODE) {
      return {
        nodeType: 'text',
        text: truncate(node.textContent),
      };
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = summarizeElement(node);
      return {
        nodeType: 'element',
        tag: element.tag,
        id: element.id,
        className: element.className,
        text: element.text,
        selector: element.selector,
        visible: element.visible,
        interactive: element.interactive,
      };
    }
    return {
      nodeType: node.nodeType,
      text: truncate(node.textContent || ''),
    };
  }

  function collectElementsFromRoot(root, out, scope) {
    const elements = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : [];
    for (const element of elements) {
      const summary = summarizeElement(element);
      summary.scope = scope;
      out.push(summary);
      if (element.shadowRoot) {
        collectElementsFromRoot(element.shadowRoot, out, `${scope || 'document'}::shadow(${summary.selector})`);
      }
    }
  }

  function snapshot(reason) {
    const elements = [];
    collectElementsFromRoot(document, elements, window.top === window ? 'top' : 'frame');
    return {
      version: VERSION,
      reason,
      url: location.href,
      frameUrl: location.href,
      referrer: document.referrer || null,
      title: document.title || null,
      isTopFrame: window.top === window,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY),
        devicePixelRatio: window.devicePixelRatio,
      },
      elementCount: elements.length,
      elements,
    };
  }

  async function postEvent(event) {
    if (!state.recording && event.type !== 'client_status') return;
    const body = {
      ...event,
      clientTime: now(),
      url: location.href,
      title: document.title || null,
      isTopFrame: window.top === window,
    };

    try {
      await fetch(`${COLLECTOR}/api/event`, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      try {
        await chrome.runtime.sendMessage({ type: 'collectorEvent', event: body });
      } catch (messageError) {
        // If both paths fail, the local collector is not available.
      }
    }
  }

  async function requestScreenshot(reason, relatedEventId) {
    if (!state.recording || window.top !== window) return;
    try {
      await chrome.runtime.sendMessage({
        type: 'captureScreenshot',
        context: {
          reason,
          relatedEventId,
          url: location.href,
          title: document.title || null,
        },
      });
    } catch (error) {
      // Screenshot capture is best-effort; DOM data is still recorded.
    }
  }

  async function captureSnapshot(reason) {
    if (!state.recording) return;
    const id = eventId('snapshot');
    await postEvent({
      type: 'page_snapshot',
      eventId: id,
      reason,
      capturedAt: now(),
      snapshot: snapshot(reason),
    });
    await requestScreenshot(`snapshot_${reason}`, id);
  }

  function normalizeMutation(record) {
    if (record.type === 'childList') {
      return {
        type: record.type,
        target: summarizeNode(record.target),
        added: Array.from(record.addedNodes).slice(0, 30).map(summarizeNode),
        removed: Array.from(record.removedNodes).slice(0, 30).map(summarizeNode),
        addedCount: record.addedNodes.length,
        removedCount: record.removedNodes.length,
      };
    }

    if (record.type === 'attributes') {
      const element = record.target;
      const attr = record.attributeName;
      return {
        type: record.type,
        attributeName: attr,
        target: summarizeNode(element),
        oldValue: isSensitiveName(attr) ? '[masked-sensitive]' : truncate(record.oldValue, MAX_ATTR),
        newValue: isSensitiveName(attr) ? '[masked-sensitive]' : truncate(element.getAttribute(attr), MAX_ATTR),
      };
    }

    if (record.type === 'characterData') {
      return {
        type: record.type,
        target: summarizeNode(record.target.parentElement || record.target),
        oldValue: truncate(record.oldValue),
        newValue: truncate(record.target.textContent),
      };
    }

    return { type: record.type };
  }

  function scheduleMutationFlush() {
    if (state.flushTimer) return;
    state.flushTimer = window.setTimeout(flushMutations, 350);
  }

  async function flushMutations() {
    state.flushTimer = null;
    if (!state.recording || state.pendingMutations.length === 0) return;

    const records = state.pendingMutations.splice(0, MAX_MUTATIONS_PER_BATCH);
    const dropped = state.pendingMutations.length;
    if (dropped) state.pendingMutations = [];

    await postEvent({
      type: 'mutation_batch',
      eventId: eventId('mutation'),
      recordCount: records.length,
      droppedCount: dropped,
      records,
    });
  }

  function startObserver() {
    if (state.observer) return;
    state.observer = new MutationObserver((records) => {
      if (!state.recording) return;
      for (const record of records) {
        state.pendingMutations.push(normalizeMutation(record));
      }
      scheduleMutationFlush();
    });
    state.observer.observe(document.documentElement || document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
      characterDataOldValue: true,
    });
  }

  function stopObserver() {
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    state.pendingMutations = [];
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
  }

  async function handleClick(event) {
    if (!state.recording) return;
    const id = eventId('click');
    await postEvent({
      type: 'click',
      eventId: id,
      button: event.button,
      buttons: event.buttons,
      clientX: Math.round(event.clientX),
      clientY: Math.round(event.clientY),
      pageX: Math.round(event.pageX),
      pageY: Math.round(event.pageY),
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      target: summarizeElement(event.target.closest ? event.target.closest('*') : event.target),
    });
    await requestScreenshot('click', id);
    window.setTimeout(() => captureSnapshot('after_click'), 800);
  }

  function startRouteWatcher() {
    if (state.routeTimer) return;
    state.lastUrl = location.href;
    state.routeTimer = window.setInterval(() => {
      if (!state.recording) return;
      if (location.href === state.lastUrl) return;
      const from = state.lastUrl;
      state.lastUrl = location.href;
      postEvent({
        type: 'navigation',
        eventId: eventId('navigation'),
        reason: 'url_changed',
        from,
        to: location.href,
      });
      window.setTimeout(() => captureSnapshot('navigation'), 700);
    }, 600);
  }

  function stopRouteWatcher() {
    if (state.routeTimer) {
      clearInterval(state.routeTimer);
      state.routeTimer = null;
    }
  }

  function setRecording(value, reason = 'manual') {
    const next = Boolean(value);
    if (state.recording === next) {
      if (next) captureSnapshot(reason);
      return;
    }

    state.recording = next;
    if (next) {
      startObserver();
      startRouteWatcher();
      window.setTimeout(() => captureSnapshot(reason || 'start'), 250);
    } else {
      flushMutations();
      stopObserver();
      stopRouteWatcher();
    }
  }

  async function syncInitialState() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'getRecordingState' });
      const recording = Boolean(response && response.result && response.result.recording);
      setRecording(recording, 'content_loaded');
    } catch (error) {
      // The background worker may be asleep; popup start will inject and enable this script.
    }
  }

  window.addEventListener('click', handleClick, true);
  window.addEventListener('beforeunload', () => {
    if (!state.recording) return;
    postEvent({
      type: 'navigation',
      eventId: eventId('beforeunload'),
      reason: 'beforeunload',
      from: location.href,
    });
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.type === 'setRecording') {
      setRecording(message.value, message.reason || 'message');
      sendResponse({ ok: true });
      return;
    }
    if (message && message.type === 'captureSnapshot') {
      captureSnapshot(message.reason || 'manual');
      sendResponse({ ok: true });
    }
  });

  window.__manualElementTracker = {
    version: VERSION,
    captureSnapshot,
    setRecording,
  };

  syncInitialState();
})();
