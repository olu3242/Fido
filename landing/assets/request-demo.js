// Synthetic exploration only: no API calls, matter commands, analytics or browser storage.
document.documentElement.classList.add('js');
const tabs = [...document.querySelectorAll('[data-persona]')];
const panels = [...document.querySelectorAll('.persona-panel')];
const roleInput = document.querySelector('input[name="role"]');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const tablist = document.querySelector('.persona-tabs');
tablist?.setAttribute('role', 'tablist');
tabs.forEach(tab => {
  const key = tab.dataset.persona;
  tab.id = 'tab-' + key;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'persona-' + key);
});
panels.forEach(panel => {
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'tab-' + panel.dataset.role);
  panel.querySelector('.stage-controls').hidden = false;
});
function chooseRole(key, focus = false) {
  const selected = tabs.find(tab => tab.dataset.persona === key);
  if (!selected) return;
  tabs.forEach(tab => {
    const on = tab === selected;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  });
  panels.forEach(panel => {
    const on = panel.dataset.role === key;
    panel.hidden = !on;
    panel.classList.toggle('is-active', on);
  });
  if (roleInput) roleInput.value = key;
  const panel = panels.find(panel => panel.dataset.role === key);
  document.body.classList.remove(...tabs.map(tab => 'r-' + tab.dataset.persona));
  document.body.classList.add('r-' + key);
  document.body.dataset.activePersona = key;
  const heading = document.querySelector('.form-heading #form-title');
  const summary = document.querySelector('.form-heading [data-persona-summary]');
  if (heading) heading.textContent = panel.dataset.formTitle;
  if (summary) summary.textContent = panel.dataset.formSummary;
  if (focus) {
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ behavior: reduced.matches ? 'instant' : 'smooth', block: 'nearest', inline: 'nearest' });
  }
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', event => { event.preventDefault(); chooseRole(tab.dataset.persona); });
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next != null) { event.preventDefault(); chooseRole(tabs[next].dataset.persona, true); }
  });
});
panels.forEach(panel => {
  const steps = [...panel.querySelectorAll('.workflow-stage')];
  const prev = panel.querySelector('[data-stage-prev]'), next = panel.querySelector('[data-stage-next]');
  const update = () => {
    const index = steps.findIndex(step => step.open);
    panel.querySelector('[data-stage-count]').textContent = index < 0 ? 'Choose a stage to explore' : `Step ${index + 1} of 4`;
    steps.forEach(step => step.querySelector('summary').setAttribute('aria-expanded', String(step.open)));
    prev.disabled = index <= 0;
    next.disabled = index === steps.length - 1;
  };
  const show = index => {
    steps.forEach((step, i) => { step.open = i === index; });
    update();
    steps[index].querySelector('summary').focus({ preventScroll: true });
  };
  steps.forEach(step => step.addEventListener('toggle', update));
  prev.addEventListener('click', () => show(Math.max(0, steps.findIndex(step => step.open) - 1)));
  next.addEventListener('click', () => show(Math.min(steps.length - 1, steps.findIndex(step => step.open) + 1)));
  update();
});
chooseRole(roleInput?.value || panels.find(panel => panel.classList.contains('is-active'))?.dataset.role || 'owner');
// A server validation response keeps its values and announces actionable errors.
document.querySelector('#form-errors')?.focus({ preventScroll: false });
