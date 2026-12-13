browser.searchListView.enable().then(supported => {
  if (!supported) {
    console.warn(
      "SearchListView: ta wersja programu nie ma ustawienia gloda.show_as_list_by_default."
    );
  }
});

// Zapisane filtry leżą w storage.local pod kluczem savedFilters; pasek w oknie poczty dostaje ich kopię.
let known = "";

async function pushFilters(list) {
  const filters = Array.isArray(list) ? list : [];
  known = JSON.stringify(filters);
  await browser.searchListView.setFilters(filters);
}

browser.searchListView.onFiltersChanged.addListener(filters => {
  known = JSON.stringify(filters);
  browser.storage.local.set({ savedFilters: filters }).catch(console.error);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area == "local" && changes.savedFilters) {
    const next = changes.savedFilters.newValue || [];
    if (JSON.stringify(next) != known) {
      pushFilters(next).catch(console.error);
    }
  }
});

browser.storage.local
  .get({ savedFilters: [] })
  .then(({ savedFilters }) => pushFilters(savedFilters))
  .catch(console.error);
