const radios = document.querySelectorAll('input[name="mode"]');

function markSelected() {
  radios.forEach((r) => r.parentElement.classList.toggle('selected', r.checked));
}

chrome.storage.sync.get(['pinMode'], (result) => {
  // Anything unrecognized (e.g. the removed "reorder" mode) shows as floating
  const current = result.pinMode === 'above' ? 'above' : 'floating';
  radios.forEach((r) => { r.checked = r.value === current; });
  markSelected();
});

radios.forEach((r) => {
  r.addEventListener('change', () => {
    if (!r.checked) return;
    chrome.storage.sync.set({ pinMode: r.value });
    markSelected();
  });
});