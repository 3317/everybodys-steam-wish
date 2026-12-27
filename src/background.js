// The only background work: open (or focus) the roundup page when the toolbar button is clicked.
const api = globalThis.browser ?? globalThis.chrome;

api.action.onClicked.addListener(() => {
  api.tabs.create({ url: api.runtime.getURL('app.html') });
});
