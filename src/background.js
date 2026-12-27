// Background work: open the roundup page from the toolbar button, and again after an update.
const api = globalThis.browser ?? globalThis.chrome;

const open = () => api.tabs.create({ url: api.runtime.getURL('app.html') });
api.action.onClicked.addListener(open);

// "Reload" in the update notice closes the page along with the old version; bring it back.
api.runtime.onInstalled.addListener(async () => {
  const { reopen } = await api.storage.local.get('reopen');
  if (!reopen) return;
  await api.storage.local.remove('reopen');
  open();
});
