// Background work: show the roundup page from the toolbar button.
const api = globalThis.browser ?? globalThis.chrome;

/** Goes to the page if it is already open; two of them would overwrite each other's saved data. */
async function open() {
  try {
    const [page] = await api.runtime.getContexts({ contextTypes: ['TAB'] });
    await api.tabs.update(page.tabId, { active: true });
    await api.windows.update(page.windowId, { focused: true });
  } catch { await api.tabs.create({ url: api.runtime.getURL('app.html') }); } // not open
}
api.action.onClicked.addListener(open);

// zip only: start
// "Reload" in the update notice closes the page along with the old version; bring it back.
api.runtime.onInstalled.addListener(async () => {
  const { reopen } = await api.storage.local.get('reopen');
  if (!reopen) return;
  await api.storage.local.remove('reopen');
  open();
});
// zip only: end
