browser.searchListView.enable().then(supported => {
  if (!supported) {
    console.warn(
      "SearchListView: ta wersja programu nie ma ustawienia gloda.show_as_list_by_default."
    );
  }
});
