// Progressive enhancement. All commands and period/view links work without JavaScript.
const menu = document.querySelector('.cc-menu');
const nav = document.querySelector('#workspace-nav');
const phone = matchMedia('(max-width: 860px)');
function expand(open) {
  menu.hidden = !phone.matches;
  nav.hidden = !open;
  menu.setAttribute('aria-expanded', String(open));
}
if (menu && nav) {
  expand(!phone.matches);
  menu.addEventListener('click', () => expand(nav.hidden));
  document.addEventListener('keydown', event => {
    if (phone.matches && !nav.hidden && event.key === 'Escape') {
      expand(false);
      menu.focus();
    }
  });
  phone.addEventListener('change', () => expand(!phone.matches));
}
const loading = document.querySelector('#cc-loading');
function busy(state) {
  if (!loading) return;
  loading.hidden = !state;
  document.querySelector('.cc-grid').setAttribute('aria-busy', String(state));
}
document.addEventListener('submit', e => {
  if (e.target.closest('.cc-controls')) busy(true);
});
document.querySelectorAll('.cc a[href^="/app/command"]').forEach(a => a.addEventListener('click', e => {
  if (a.hash && a.pathname === location.pathname && a.search === location.search) return;
  if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) busy(true);
}));
window.addEventListener('pageshow', () => busy(false));
function reveal() {
  const target = document.getElementById(location.hash.slice(1));
  if (!target?.closest('.cc')) return;
  const more = target.closest('details.cc-more,details#analytics');
  if (more) {
    more.open = true;
    target.scrollIntoView({ block: 'start' });
    if (target.matches('article')) target.focus({ preventScroll: true });
  }
}
window.addEventListener('hashchange', reveal);
reveal();
