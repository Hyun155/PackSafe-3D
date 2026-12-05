const controls = [...document.querySelectorAll('[data-studio-mode]')];

export function selectStudioMode(mode) {
  const selected = controls.find(button => button.dataset.studioMode === mode);
  if (!selected || selected.getAttribute('aria-pressed') === 'true') return;
  for (const button of controls) {
    const active = button.dataset.studioMode === mode;
    button.setAttribute('aria-pressed', String(active));
    document.getElementById(button.getAttribute('aria-controls')).hidden = !active;
  }
  document.getElementById('studio').dispatchEvent(new CustomEvent('studiomodechange', {detail: mode}));
}

function modeFromLink(initial = false) {
  if (['#photo-title', '#product-analysis', '#drop-lab', '#studio-photo'].includes(location.hash)) return 'photo';
  if (location.hash === '#studio-batch' ||
    (initial && new URL(location.href).searchParams.has('template'))) return 'batch';
}

for (const button of controls) {
  button.addEventListener('click', () => {
    const {studioMode} = button.dataset;
    history.replaceState(history.state, '', '#studio-' + studioMode);
    selectStudioMode(studioMode);
  });
}
window.addEventListener('hashchange', () => {
  const mode = modeFromLink();
  if (!mode) return;
  selectStudioMode(mode);
  if (['#studio-photo', '#studio-batch'].includes(location.hash)) {
    document.getElementById('studio').scrollIntoView();
  }
});
selectStudioMode(modeFromLink(true) ?? 'photo');
