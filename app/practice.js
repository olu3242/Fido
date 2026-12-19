// Small progressive enhancement; the server remains authoritative for every field and command.
(() => {
  if (window.__fidoPractice) return;
  window.__fidoPractice = true;
  const scalar = input => input.hasAttribute('data-readonly-value') ? JSON.parse(input.dataset.readonlyValue) : input.value === '' ? '' : input.dataset.fieldType === 'boolean' ? input.value === 'true' : ['integer', 'money', 'decimal'].includes(input.dataset.fieldType) ? Number(input.value) : input.value;
  const values = root => Object.fromEntries([...root.querySelectorAll('[data-field-key]')].map(input => [input.dataset.fieldKey, scalar(input)]));
  const matches = (condition, data) => {
    if (!condition) return true;
    if (Array.isArray(condition.all)) return condition.all.every(c => matches(c, data));
    if (Array.isArray(condition.any)) return condition.any.some(c => matches(c, data));
    if (condition.not) return !matches(condition.not, data);
    if (Object.hasOwn(condition, 'equals')) return data[condition.field] === condition.equals;
    return (data[condition.field] != null && data[condition.field] !== '') === condition.present;
  };
  const parse = text => { try { return text ? JSON.parse(text) : undefined; } catch { return undefined; } };
  function refresh(root) {
    const data = values(root);
    root.querySelectorAll('[data-visible-when]').forEach(container => {
      const visible = matches(parse(container.dataset.visibleWhen), data);
      container.hidden = !visible;
      container.querySelectorAll('input,select,textarea').forEach(input => {
        input.disabled = !visible;
        input.required = visible && (container.dataset.baseRequired === 'true' || !!container.dataset.requiredWhen && matches(parse(container.dataset.requiredWhen), data));
      });
    });
  }
  function bind(root) {
    root.querySelectorAll('[data-practice-fields]').forEach(fields => {
      if (fields.dataset.bound) return;
      fields.dataset.bound = 'true';
      fields.addEventListener('input', () => refresh(fields));
      fields.addEventListener('change', () => refresh(fields));
      refresh(fields);
    });
  }
  bind(document);
  document.querySelectorAll('[data-practice-binding-select]').forEach(select => {
    select.addEventListener('change', () => { const input = select.form?.querySelector('[data-practice-binding-hash]'); if (input) input.value = select.selectedOptions[0]?.dataset.hash || ''; });
  });
  document.querySelectorAll('form[data-practice-intake]').forEach(form => {
    const select = form.querySelector('[data-practice-select]'), fragment = form.querySelector('[data-practice-intake-fields]');
    const hash = form.elements.expected_template_hash, previous = form.elements.previous_template_id;
    const cacheInput = form.elements.practice_cache, note = form.querySelector('[data-practice-change-note]');
    let cache = parse(cacheInput.value) || {}, current = previous.value, request = 0, controller;
    const capture = () => { if (current) cache[current] = values(fragment); cacheInput.value = JSON.stringify(cache); };
    select.addEventListener('change', async () => {
      capture();
      const selected = select.selectedOptions[0], id = select.value, expectedHash = selected?.dataset.hash || '';
      const generation = ++request;
      controller?.abort(); controller = new AbortController();
      hash.value = ''; previous.value = current;
      fragment.setAttribute('aria-busy', 'true');
      // Freeze the old schema while the explicit selection is being loaded.
      fragment.querySelectorAll('input,select,textarea').forEach(input => { input.disabled = true; });
      if (!id) { fragment.replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Choose a practice to load its fields.' })); fragment.removeAttribute('aria-busy'); current = ''; previous.value = ''; return; }
      note.textContent = 'Loading selected practice. Entered information is retained on this page.';
      try {
        const url = new URL('/app/practices/intake-fields', location.origin);
        url.searchParams.set('template_id', id); url.searchParams.set('template_hash', expectedHash);
        const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' }, signal: controller.signal, redirect: 'error', cache: 'no-store' });
        if (!response.ok) throw new Error('Selection unavailable');
        const text = await response.text(); if (generation !== request) return;
        const documentFragment = new DOMParser().parseFromString(text, 'text/html');
        const section = documentFragment.querySelector('section[data-template-id]');
        if (!section || section.dataset.templateId !== id || section.dataset.templateHash !== expectedHash) throw new Error('Selection changed');
        fragment.replaceChildren(document.importNode(section, true));
        const stored = cache[id] || {};
        fragment.querySelectorAll('[data-field-key]').forEach(input => { if (Object.hasOwn(stored, input.dataset.fieldKey)) input.value = String(stored[input.dataset.fieldKey] ?? ''); });
        current = id; previous.value = id; hash.value = expectedHash;
        bind(fragment);
        note.textContent = 'Selected practice loaded. Other practice values remain on this page; only this configuration is saved.';
      } catch (error) {
        if (generation !== request || error.name === 'AbortError') return;
        note.textContent = 'Could not load the selected configuration. Use “Load selected practice fields” to retry without losing entered information.';
      } finally { if (generation === request) fragment.removeAttribute('aria-busy'); }
    });
    form.addEventListener('submit', capture);
  });
})();
