const $ = id => document.getElementById(id);
const say = text => ($("status").textContent = text);

async function load() {
  const { savedFilters } = await browser.storage.local.get({ savedFilters: [] });
  return Array.isArray(savedFilters) ? savedFilters : [];
}

async function showCount() {
  const n = (await load()).length;
  $("count").textContent = `Liczba zapisanych filtrów: ${n}.`;
}

// Przyjmuje tylko znane pola, żeby plik z innego źródła nie wniósł niczego obcego.
function clean(raw) {
  if (!raw || typeof raw != "object" || typeof raw.name != "string" || !raw.name.trim()) {
    return null;
  }
  const c = raw.criteria || {};
  const days = Number(c.dateRange?.days);
  const sort = raw.sortOrder;
  const shortcut = Number(raw.shortcutIndex);
  const date = v => (typeof v == "string" && !isNaN(Date.parse(v)) ? v : null);
  return {
    id: typeof raw.id == "string" && raw.id ? raw.id : crypto.randomUUID(),
    name: raw.name.trim().slice(0, 80),
    query: typeof raw.query == "string" ? raw.query.trim() : "",
    criteria: {
      unreadOnly: !!c.unreadOnly,
      starredOnly: !!c.starredOnly,
      hasAttachment: !!c.hasAttachment,
      tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
      dateRange: days > 0 ? { days } : null,
      scope: Array.isArray(c.scope) ? c.scope.map(String) : [],
    },
    sortOrder: sort && Number.isInteger(sort.type) && Number.isInteger(sort.order) ? { type: sort.type, order: sort.order } : null,
    pinned: !!raw.pinned,
    shortcutIndex: shortcut >= 1 && shortcut <= 9 ? shortcut : null,
    createdAt: date(raw.createdAt) || new Date().toISOString(),
    lastUsedAt: date(raw.lastUsedAt),
  };
}

$("export").addEventListener("click", async () => {
  const savedFilters = await load();
  const blob = new Blob([JSON.stringify({ format: "searchlistview-filters", version: 1, savedFilters }, null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "searchlistview-filtry.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  say(`Wyeksportowano filtry: ${savedFilters.length}.`);
});

$("import").addEventListener("click", () => $("file").click());

$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) {
    return;
  }
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data?.savedFilters;
    if (!Array.isArray(list)) {
      throw new Error("brak listy savedFilters");
    }
    const incoming = list.map(clean).filter(Boolean);
    const result = $("replace").checked ? [] : await load();
    for (const f of incoming) {
      const i = result.findIndex(x => x.id == f.id);
      if (i >= 0) result[i] = f;
      else result.push(f);
    }
    // Jeden numer skrótu może należeć tylko do jednego filtra: wygrywa ostatni.
    const taken = new Set();
    for (const f of [...result].reverse()) {
      if (f.shortcutIndex && taken.has(f.shortcutIndex)) f.shortcutIndex = null;
      else if (f.shortcutIndex) taken.add(f.shortcutIndex);
    }
    await browser.storage.local.set({ savedFilters: result });
    await showCount();
    say(`Zaimportowano filtry: ${incoming.length}. Pominięto: ${list.length - incoming.length}.`);
  } catch (e) {
    say(`Nie udało się zaimportować pliku: ${e.message}.`);
  }
});

browser.storage.onChanged.addListener(showCount);
showCount();
