/* global ExtensionCommon, Services, Ci */
"use strict";

var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  GlodaMsgSearcher: "resource:///modules/gloda/GlodaMsgSearcher.sys.mjs",
  GlodaSyntheticView: "resource:///modules/gloda/GlodaSyntheticView.sys.mjs",
});

const PREF = "gloda.show_as_list_by_default";
const MAIN_DOC = "chrome://messenger/content/messenger.xhtml";
const LISTENER_ID = "searchListViewFilters";
const BAR_ID = "slvBar";
const STYLE_ID = "slvStyle";
const SCAN_LIMIT = 5000;
const DATE_RANGES = [7, 30, 90, 365];
const F = Ci.nsMsgFolderFlags;
const SKIPPED_FOLDERS = F.Trash | F.Junk | F.Queue | F.Templates | F.Virtual;

let filters = [];
let lastDeleted = null;
let started = false;
let runSeq = 0;
const changeListeners = new Set();

// --- stan wyszukiwania: { query, criteria } ---

function normState(s = {}) {
  const c = s.criteria || {};
  const days = Number(c.dateRange?.days);
  return {
    query: String(s.query || "").trim(),
    criteria: {
      unreadOnly: !!c.unreadOnly,
      starredOnly: !!c.starredOnly,
      hasAttachment: !!c.hasAttachment,
      tags: Array.isArray(c.tags) ? [...new Set(c.tags.map(String))].sort() : [],
      dateRange: days > 0 ? { days } : null,
      scope: Array.isArray(c.scope) ? [...new Set(c.scope.map(String))].sort() : [],
    },
  };
}

function stateKey(s) {
  return JSON.stringify(normState(s));
}

function hasCriteria(c) {
  return c.unreadOnly || c.starredOnly || c.hasAttachment || c.tags.length > 0 || !!c.dateRange || c.scope.length > 0;
}

function byId(id) {
  return id ? filters.find(f => f.id == id) || null : null;
}

function emit() {
  const copy = JSON.parse(JSON.stringify(filters));
  for (const fire of changeListeners) {
    fire.async(copy);
  }
  refreshAll();
}

// --- wyszukiwanie ---

function accountKey(hdr) {
  try {
    return MailServices.accounts.findAccountForServer(hdr.folder.server)?.key || "";
  } catch (e) {
    return "";
  }
}

function predicate(c) {
  const since = c.dateRange ? Date.now() - c.dateRange.days * 86400000 : 0;
  return hdr => {
    try {
      if (c.unreadOnly && hdr.isRead) return false;
      if (c.starredOnly && !hdr.isFlagged) return false;
      if (c.hasAttachment && !(hdr.flags & Ci.nsMsgMessageFlags.Attachment)) return false;
      if (since && hdr.date / 1000 < since) return false;
      if (c.tags.length) {
        const keys = hdr.getStringProperty("keywords").split(" ");
        if (!c.tags.some(t => keys.includes(t))) return false;
      }
      if (c.scope.length && !c.scope.includes(accountKey(hdr))) return false;
      return true;
    } catch (e) {
      return false;
    }
  };
}

// Tekst: indeks globalny Betterbirda (ten sam, z którego korzysta pasek wyszukiwania).
function glodaSearch(text) {
  return new Promise((resolve, reject) => {
    const searcher = new lazy.GlodaMsgSearcher(null, text);
    const collection = searcher.getCollection();
    const timer = setTimeout(() => reject(new Error("Wyszukiwanie trwa zbyt długo. Spróbuj ponownie.")), 60000);
    collection.listener = {
      onItemsAdded() {},
      onItemsModified() {},
      onItemsRemoved() {},
      onQueryCompleted() {
        clearTimeout(timer);
        const out = [];
        for (const item of collection.items) {
          try {
            const hdr = item.folderMessage;
            if (hdr) out.push(hdr);
          } catch (e) {}
        }
        resolve(out);
      },
    };
  });
}

// Bez tekstu: przegląd folderów, bo indeks globalny nie odpowiada na pytanie „nieprzeczytane”.
async function scanFolders(c, test) {
  const out = [];
  for (const account of MailServices.accounts.accounts) {
    const server = account.incomingServer;
    if (!server || (c.scope.length && !c.scope.includes(account.key))) {
      continue;
    }
    for (const folder of server.rootFolder.descendants) {
      if (folder.noSelect || folder.isSpecialFolder(SKIPPED_FOLDERS, true)) {
        continue;
      }
      if (c.unreadOnly && folder.getNumUnread(false) <= 0) {
        continue;
      }
      try {
        for (const hdr of folder.messages) {
          if (test(hdr)) {
            out.push(hdr);
            if (out.length >= SCAN_LIMIT) return out;
          }
        }
      } catch (e) {}
      await new Promise(r => setTimeout(r, 0));
    }
  }
  return out;
}

async function collect(state) {
  const test = predicate(state.criteria);
  if (state.query) {
    return (await glodaSearch(state.query)).filter(test);
  }
  if (!hasCriteria(state.criteria)) {
    throw new Error("Wpisz tekst albo wybierz co najmniej jedno kryterium.");
  }
  return scanFolders(state.criteria, test);
}

// Widok listy z gotowych nagłówków: korzysta z prototypu GlodaSyntheticView (kolumny, duplikaty z „Wszystkie”).
function makeView(hdrs, slv, sort) {
  const view = Object.create(lazy.GlodaSyntheticView.prototype);
  view.query = null;
  view.collection = { items: hdrs.map(h => ({ folderMessage: h, headerMessageID: h.messageId })) };
  view.completed = true;
  view.viewType = "global";
  view.customColumns = [];
  view.slv = slv;
  if (sort && Number.isInteger(sort.type) && Number.isInteger(sort.order)) {
    view.defaultSort = [[sort.type, sort.order]];
  }
  return view;
}

function resultsState(a3) {
  const wrapper = a3?.gViewWrapper;
  const view = wrapper?._syntheticView;
  if (!wrapper?.isSynthetic || !view || view.viewType != "global") {
    return null;
  }
  if (!view.slv) {
    // Wyniki otwarte zwykłym paskiem wyszukiwania: tytuł karty to wpisany tekst.
    view.slv = { state: normState({ query: a3.document.title || "" }), filterId: null };
  }
  return view.slv;
}

function currentSort(a3) {
  try {
    const type = a3.gViewWrapper.primarySortType;
    const order = a3.gViewWrapper.primarySortOrder;
    if (type != Ci.nsMsgViewSortType.byCustom) {
      return { type, order };
    }
  } catch (e) {}
  return null;
}

async function runSearch(win, a3, rawState, filterId) {
  const state = normState(rawState);
  const seq = ++runSeq;
  if (a3) setStatus(a3, "Szukam…");
  let hdrs;
  try {
    hdrs = await collect(state);
  } catch (e) {
    if (a3 && !a3.closed) {
      setStatus(a3, e.message);
      render(a3);
    }
    return;
  }
  if (seq != runSeq || win.closed) {
    return;
  }
  const filter = byId(filterId);
  const exact = filter && stateKey(filter) == stateKey(state);
  const count = `znaleziono ${hdrs.length} ${hdrs.length == 1 ? "wiadomość" : "wiadomości"}`;
  const announce = exact ? `Załadowano filtr ${filter.name}: ${count}.` : `Wyszukiwanie: ${count}.`;
  const view = makeView(hdrs, { state, filterId: filter?.id || null, announce }, exact ? filter.sortOrder : null);
  const title = (exact && filter.name) || state.query || "Wyszukiwanie";
  if (a3 && !a3.closed && resultsState(a3)) {
    a3.gViewWrapper?.close();
    a3.restoreState({ folderPaneVisible: false, syntheticView: view, title });
    render(a3);
  } else {
    win.document.getElementById("tabmail")?.openTab("mail3PaneTab", {
      folderPaneVisible: false,
      syntheticView: view,
      title,
    });
  }
  if (exact) {
    filter.lastUsedAt = new Date().toISOString();
    emit();
  }
}

// --- zmiany na liście filtrów ---

function setShortcut(filter, index) {
  const n = Number(index);
  filter.shortcutIndex = n >= 1 && n <= 9 ? n : null;
  if (filter.shortcutIndex) {
    for (const other of filters) {
      if (other != filter && other.shortcutIndex == filter.shortcutIndex) {
        other.shortcutIndex = null;
      }
    }
  }
}

function addFilter(state, meta, sort) {
  const s = normState(state);
  const filter = {
    id: Services.uuid.generateUUID().toString().slice(1, -1),
    name: meta.name,
    query: s.query,
    criteria: s.criteria,
    sortOrder: sort,
    pinned: !!meta.pinned,
    shortcutIndex: null,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  filters.push(filter);
  setShortcut(filter, meta.shortcutIndex);
  return filter;
}

function moveFilter(id, delta) {
  const i = filters.findIndex(f => f.id == id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= filters.length) {
    return false;
  }
  [filters[i], filters[j]] = [filters[j], filters[i]];
  return true;
}

function removeFilter(id) {
  const index = filters.findIndex(f => f.id == id);
  if (index < 0) {
    return null;
  }
  const [filter] = filters.splice(index, 1);
  lastDeleted = { filter, index };
  return filter;
}

function undoRemove() {
  if (!lastDeleted) {
    return null;
  }
  const { filter, index } = lastDeleted;
  lastDeleted = null;
  filters.splice(Math.min(index, filters.length), 0, filter);
  setShortcut(filter, filter.shortcutIndex);
  return filter;
}

// --- interfejs ---

const CSS = `
#${BAR_ID} {
  flex: 0 0 auto; display: flex; flex-direction: column; gap: 4px; padding: 6px 8px;
  border-bottom: 1px solid var(--layout-border-1, color-mix(in srgb, currentColor 25%, transparent));
  background: var(--layout-background-1, Field); color: var(--layout-color-1, FieldText);
}
#${BAR_ID} .slv-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; }
#${BAR_ID} .slv-row:empty, #${BAR_ID} .slv-status:empty { display: none; }
#${BAR_ID} .slv-query { flex: 1 1 180px; min-width: 120px; min-height: 26px; }
#${BAR_ID} select, .slv-dialog select { min-height: 26px; max-width: 200px; }
.slv-pill, .slv-toggle {
  min-height: 26px; margin: 0; padding: 2px 12px; border-radius: 999px; cursor: pointer; font: inherit;
  border: 1px solid color-mix(in srgb, currentColor 45%, transparent); background: transparent; color: inherit;
}
.slv-toggle { border-radius: 4px; }
.slv-pill:hover, .slv-toggle:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.slv-pill[aria-pressed="true"], .slv-toggle[aria-pressed="true"] {
  background: AccentColor; color: AccentColorText; border-color: AccentColor; font-weight: 600;
}
#${BAR_ID} .button, .slv-dialog .button { margin: 0; min-height: 26px; }
#${BAR_ID} :focus-visible, .slv-dialog :focus-visible { outline: 2px solid AccentColor; outline-offset: 2px; }
#${BAR_ID} .slv-status { font-size: 0.9em; }
.slv-dialog {
  min-width: 320px; max-width: min(560px, 90vw); max-height: 80vh; overflow: auto; padding: 16px; border-radius: 8px;
  border: 1px solid var(--layout-border-1, color-mix(in srgb, currentColor 30%, transparent));
  background: var(--layout-background-1, Field); color: var(--layout-color-1, FieldText);
}
#slvBar [hidden], .slv-dialog [hidden] { display: none !important; }
.slv-dialog::backdrop { background: rgba(0, 0, 0, 0.35); }
.slv-dialog h2 { margin: 0 0 12px; font-size: 1.2em; }
.slv-dialog label { display: block; margin: 8px 0; }
.slv-dialog input[type="text"] { display: block; width: 100%; box-sizing: border-box; min-height: 28px; margin-top: 4px; }
.slv-dialog ul { list-style: none; margin: 0 0 12px; padding: 0; }
.slv-dialog li { display: flex; align-items: center; gap: 6px; padding: 4px 0; }
.slv-dialog li .slv-name { flex: 1; min-width: 0; text-align: start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slv-dialog .slv-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.slv-dialog .slv-status { min-height: 1.4em; display: flex; align-items: center; gap: 8px; }
@media (prefers-reduced-motion: no-preference) {
  .slv-pill, .slv-toggle { transition: background-color 0.1s; }
}
`;

function el(doc, tag, props = {}, ...children) {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k == "text") node.textContent = v;
    else if (k == "on") for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

function setStatus(a3, text) {
  const node = a3.document.querySelector(`#${BAR_ID} > .slv-status`);
  if (node) node.textContent = text || "";
}

function select(doc, label, key, options, value, onChange) {
  const node = el(doc, "select", { "aria-label": label, "data-slv-key": key });
  for (const [val, text] of options) {
    node.append(el(doc, "option", { value: val, text }));
  }
  node.value = String(value);
  node.addEventListener("change", () => onChange(node.value));
  return node;
}

function showDialog(doc, dialog) {
  doc.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}

// Okno nazwy filtra: Enter zapisuje, Esc anuluje, fokus wraca tam, skąd je otwarto.
function filterDialog(doc, { title, filter, onSave }) {
  const name = el(doc, "input", { type: "text", required: true, maxlength: "80", value: filter?.name || "" });
  const pinned = el(doc, "input", { type: "checkbox", checked: filter ? !!filter.pinned : true });
  const shortcut = select(
    doc,
    "Skrót klawiszowy",
    "shortcut",
    [["", "brak"], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [n, `Ctrl+Alt+${n}`])],
    filter?.shortcutIndex || "",
    () => {}
  );
  const dialog = el(doc, "dialog", { class: "slv-dialog", "aria-labelledby": "slvDialogTitle" });
  const form = el(
    doc,
    "form",
    {
      on: {
        submit(event) {
          event.preventDefault();
          const value = name.value.trim();
          if (!value) {
            name.focus();
            return;
          }
          onSave({ name: value, pinned: pinned.checked, shortcutIndex: shortcut.value });
          dialog.close();
        },
      },
    },
    el(doc, "h2", { id: "slvDialogTitle", text: title }),
    el(doc, "label", { text: "Nazwa filtra" }, name),
    el(doc, "label", {}, pinned, " Przypnij na pasku"),
    el(doc, "label", { text: "Skrót klawiszowy: " }, shortcut),
    el(
      doc,
      "div",
      { class: "slv-actions" },
      el(doc, "button", { type: "button", class: "button", text: "Anuluj", on: { click: () => dialog.close() } }),
      el(doc, "button", { type: "submit", class: "button button-primary", text: "Zapisz" })
    )
  );
  dialog.append(form);
  showDialog(doc, dialog);
  name.select();
}

// Pełna lista z zarządzaniem: uruchom, edytuj, przesuń, usuń (z cofnięciem).
function manageDialog(a3) {
  const doc = a3.document;
  const win = a3.top;
  const list = el(doc, "ul", { "aria-label": "Zapisane filtry" });
  const statusText = el(doc, "span", { role: "status", "aria-live": "polite" });
  const undo = el(doc, "button", { type: "button", class: "button", text: "Cofnij", hidden: true });
  const close = el(doc, "button", { type: "button", class: "button", text: "Zamknij" });
  const dialog = el(doc, "dialog", { class: "slv-dialog", "aria-labelledby": "slvManageTitle" });

  function say(text, canUndo = false) {
    statusText.textContent = text;
    undo.hidden = !canUndo;
  }

  function draw(focus) {
    list.replaceChildren();
    if (!filters.length) {
      list.append(el(doc, "li", { text: "Brak zapisanych filtrów. Wyszukaj coś i użyj przycisku „Zapisz filtr”." }));
    }
    filters.forEach((f, i) => {
      const hint = f.shortcutIndex ? ` (Ctrl+Alt+${f.shortcutIndex})` : "";
      list.append(
        el(
          doc,
          "li",
          {},
          el(doc, "button", {
            type: "button",
            class: "button button-flat slv-name",
            "data-slv-key": `run-${f.id}`,
            text: `${f.name}${f.pinned ? " (przypięty)" : ""}${hint}`,
            "aria-label": `Uruchom filtr ${f.name}${f.pinned ? ", przypięty" : ""}${hint}`,
            on: {
              click() {
                dialog.close();
                runSearch(win, a3, f, f.id);
              },
            },
          }),
          el(doc, "button", {
            type: "button",
            class: "button",
            "data-slv-key": `up-${f.id}`,
            text: "↑",
            "aria-label": `Przesuń filtr ${f.name} w górę`,
            disabled: i == 0,
            on: {
              click() {
                if (moveFilter(f.id, -1)) {
                  emit();
                  draw(i > 1 ? `up-${f.id}` : `down-${f.id}`);
                  say(`Przesunięto filtr ${f.name} na pozycję ${i}.`);
                }
              },
            },
          }),
          el(doc, "button", {
            type: "button",
            class: "button",
            "data-slv-key": `down-${f.id}`,
            text: "↓",
            "aria-label": `Przesuń filtr ${f.name} w dół`,
            disabled: i == filters.length - 1,
            on: {
              click() {
                if (moveFilter(f.id, 1)) {
                  emit();
                  draw(i < filters.length - 2 ? `down-${f.id}` : `up-${f.id}`);
                  say(`Przesunięto filtr ${f.name} na pozycję ${i + 2}.`);
                }
              },
            },
          }),
          el(doc, "button", {
            type: "button",
            class: "button",
            "data-slv-key": `edit-${f.id}`,
            text: "Edytuj",
            "aria-label": `Edytuj filtr ${f.name}: nazwa, przypięcie, skrót`,
            on: {
              click() {
                filterDialog(doc, {
                  title: "Edytuj filtr",
                  filter: f,
                  onSave(meta) {
                    f.name = meta.name;
                    f.pinned = meta.pinned;
                    setShortcut(f, meta.shortcutIndex);
                    emit();
                    draw(`edit-${f.id}`);
                    say(`Zapisano filtr ${f.name}.`);
                  },
                });
              },
            },
          }),
          el(doc, "button", {
            type: "button",
            class: "button",
            text: "Usuń",
            "aria-label": `Usuń filtr ${f.name}`,
            on: {
              click() {
                removeFilter(f.id);
                emit();
                draw();
                say(`Usunięto filtr ${f.name}.`, true);
                undo.focus();
              },
            },
          })
        )
      );
    });
    if (focus) {
      const target = list.querySelector(`[data-slv-key="${focus}"]:not([disabled])`);
      (target || close).focus();
    }
  }

  undo.addEventListener("click", () => {
    const restored = undoRemove();
    if (restored) {
      emit();
      draw(`run-${restored.id}`);
      say(`Przywrócono filtr ${restored.name}.`);
    }
  });
  close.addEventListener("click", () => dialog.close());

  dialog.append(
    el(doc, "h2", { id: "slvManageTitle", text: "Zapisane filtry" }),
    list,
    el(doc, "div", { class: "slv-status" }, statusText, undo),
    el(
      doc,
      "div",
      { class: "slv-actions" },
      el(doc, "button", {
        type: "button",
        class: "button",
        text: "Nowe wyszukiwanie",
        on: {
          click() {
            dialog.close();
            const view = makeView([], { state: normState(), filterId: null, announce: "Wpisz tekst albo wybierz kryteria." }, null);
            win.document.getElementById("tabmail")?.openTab("mail3PaneTab", {
              folderPaneVisible: false,
              syntheticView: view,
              title: "Wyszukiwanie",
            });
          },
        },
      }),
      close
    )
  );
  draw();
  showDialog(doc, dialog);
}

function render(a3) {
  const doc = a3?.document;
  const pane = doc?.getElementById("threadPane");
  if (!pane) {
    return;
  }
  const win = a3.top;
  const slv = resultsState(a3);
  let bar = doc.getElementById(BAR_ID);
  if (!slv && !filters.length) {
    bar?.remove();
    return;
  }
  if (!doc.getElementById(STYLE_ID)) {
    doc.head.append(el(doc, "style", { id: STYLE_ID, text: CSS }));
  }
  if (!bar) {
    bar = el(
      doc,
      "div",
      { id: BAR_ID },
      el(doc, "div", { class: "slv-row slv-pills", role: "toolbar", "aria-label": "Zapisane filtry wyszukiwania" }),
      el(doc, "form", { class: "slv-row slv-form", role: "search", "aria-label": "Kryteria wyszukiwania" }),
      el(doc, "div", { class: "slv-status", role: "status", "aria-live": "polite" })
    );
    pane.prepend(bar);
  }
  const focusKey = bar.contains(doc.activeElement) ? doc.activeElement.getAttribute("data-slv-key") : null;
  const [pills, form] = bar.children;

  // Przypięte filtry jako pigułki, pełna lista w oknie „Filtry”.
  pills.replaceChildren();
  for (const f of filters.filter(x => x.pinned)) {
    const active = !!slv && slv.filterId == f.id && stateKey(slv.state) == stateKey(f);
    pills.append(
      el(doc, "button", {
        type: "button",
        class: "slv-pill",
        "data-slv-key": `pill-${f.id}`,
        "aria-pressed": active ? "true" : "false",
        title: f.shortcutIndex ? `Ctrl+Alt+${f.shortcutIndex}` : null,
        text: f.name,
        on: { click: () => runSearch(win, a3, f, f.id) },
      })
    );
  }
  pills.append(
    el(doc, "button", {
      type: "button",
      class: "button",
      "data-slv-key": "manage",
      "aria-haspopup": "dialog",
      text: filters.length ? `Filtry (${filters.length})` : "Filtry",
      "aria-label": `Wszystkie zapisane filtry: ${filters.length}`,
      on: { click: () => manageDialog(a3) },
    })
  );

  // Kryteria tylko na liście wyników wyszukiwania.
  form.replaceChildren();
  form.onsubmit = null;
  form.hidden = !slv;
  if (slv) {
    const { state } = slv;
    const c = state.criteria;
    const change = mutate => {
      const next = normState(state);
      mutate(next);
      runSearch(win, a3, next, slv.filterId);
    };
    const query = el(doc, "input", {
      type: "search",
      class: "slv-query",
      "data-slv-key": "query",
      "aria-label": "Tekst wyszukiwania",
      placeholder: "Szukaj we wszystkich wiadomościach",
      value: state.query,
    });
    form.onsubmit = event => {
      event.preventDefault();
      change(s => (s.query = query.value));
    };
    const toggle = (key, label) =>
      el(doc, "button", {
        type: "button",
        class: "slv-toggle",
        "data-slv-key": key,
        "aria-pressed": c[key] ? "true" : "false",
        text: label,
        on: { click: () => change(s => ((s.query = query.value), (s.criteria[key] = !c[key]))) },
      });
    const tags = MailServices.tags.getAllTags().map(t => [t.key, t.tag]);
    const accounts = MailServices.accounts.accounts
      .filter(a => a.incomingServer)
      .map(a => [a.key, a.incomingServer.prettyName]);
    const filter = byId(slv.filterId);
    const dirty = filter && stateKey(filter) != stateKey(state);
    const save = () =>
      filterDialog(doc, {
        title: "Zapisz filtr",
        onSave(meta) {
          const created = addFilter(state, meta, currentSort(a3));
          slv.state = normState(created);
          slv.filterId = created.id;
          emit();
          setStatus(a3, `Zapisano filtr ${created.name}.`);
        },
      });
    form.append(
      query,
      toggle("unreadOnly", "Nieprzeczytane"),
      toggle("starredOnly", "Z gwiazdką"),
      toggle("hasAttachment", "Z załącznikiem"),
      select(doc, "Etykieta", "tag", [["", "Etykieta: dowolna"], ...tags], c.tags[0] || "", v =>
        change(s => ((s.query = query.value), (s.criteria.tags = v ? [v] : [])))
      ),
      select(
        doc,
        "Okres",
        "date",
        [["", "Okres: dowolny"], ...DATE_RANGES.map(d => [d, `Ostatnie ${d} dni`])],
        c.dateRange?.days || "",
        v => change(s => ((s.query = query.value), (s.criteria.dateRange = v ? { days: Number(v) } : null)))
      ),
      select(doc, "Konto", "scope", [["", "Konto: wszystkie"], ...accounts], c.scope[0] || "", v =>
        change(s => ((s.query = query.value), (s.criteria.scope = v ? [v] : [])))
      ),
      el(doc, "button", { type: "submit", class: "button", "data-slv-key": "search", text: "Szukaj" }),
      dirty &&
        el(doc, "button", {
          type: "button",
          class: "button",
          "data-slv-key": "update",
          text: "Aktualizuj filtr",
          "aria-label": `Aktualizuj filtr ${filter.name} bieżącymi kryteriami`,
          on: {
            click() {
              const s = normState(state);
              filter.query = s.query;
              filter.criteria = s.criteria;
              filter.sortOrder = currentSort(a3);
              emit();
              setStatus(a3, `Zaktualizowano filtr ${filter.name}.`);
              doc.querySelector(`#${BAR_ID} [data-slv-key="save"]`)?.focus();
            },
          },
        }),
      el(doc, "button", {
        type: "button",
        class: "button",
        "data-slv-key": "save",
        "aria-haspopup": "dialog",
        text: dirty ? "Zapisz jako nowy" : "Zapisz filtr",
        on: { click: save },
      })
    );
    if (slv.announce) {
      const text = slv.announce;
      delete slv.announce;
      a3.setTimeout(() => setStatus(a3, text), 300);
    }
  }
  if (focusKey) {
    doc.querySelector(`#${BAR_ID} [data-slv-key="${focusKey}"]`)?.focus();
  }
}

// --- podpinanie okien i kart ---

function about3Panes(win) {
  const out = [];
  for (const tab of win.document.getElementById("tabmail")?.tabInfo ?? []) {
    const a3 = tab.chromeBrowser?.contentWindow;
    if (tab.mode?.name == "mail3PaneTab" && a3?.document?.getElementById("threadPane")) {
      out.push(a3);
    }
  }
  return out;
}

function mainWindows() {
  return [...Services.wm.getEnumerator("mail:3pane")];
}

function refreshAll() {
  for (const win of mainWindows()) {
    for (const a3 of about3Panes(win)) {
      try {
        render(a3);
      } catch (e) {
        console.error("SearchListView:", e);
      }
    }
  }
}

function hookA3(a3) {
  if (!a3?.document?.getElementById("threadPane") || typeof a3.restoreState != "function") {
    return false;
  }
  if (!a3._slvOnChange) {
    a3._slvOnChange = () => a3.setTimeout(() => render(a3), 0);
    a3.addEventListener("folderURIChanged", a3._slvOnChange);
  }
  render(a3);
  return true;
}

function hookTab(tab) {
  if (tab?.mode?.name != "mail3PaneTab") {
    return;
  }
  const browser = tab.chromeBrowser;
  const tryHook = () => {
    try {
      return hookA3(browser?.contentWindow);
    } catch (e) {
      console.error("SearchListView:", e);
      return true;
    }
  };
  if (!tryHook()) {
    browser?.addEventListener("load", () => setTimeout(tryHook, 0), { capture: true, once: true });
  }
}

const tabMonitor = {
  monitorName: "searchListViewFilters",
  onTabTitleChanged() {},
  onTabClosing() {},
  onTabPersist() {},
  onTabRestored: tab => hookTab(tab),
  onTabOpened: tab => hookTab(tab),
  onTabSwitched: tab => hookTab(tab),
};

// Ctrl+Alt+1…9 uruchamia filtr z przypisanym numerem.
function onKeyDown(event) {
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey || event.repeat) {
    return;
  }
  const match = /^Digit([1-9])$/.exec(event.code || "");
  const filter = match && filters.find(f => f.shortcutIndex == Number(match[1]));
  if (!filter) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const win = event.currentTarget;
  runSearch(win, win.document.getElementById("tabmail")?.currentAbout3Pane || null, filter, filter.id);
}

function hookWindow(win) {
  const tabmail = win.document.getElementById("tabmail");
  if (!tabmail) {
    return;
  }
  if (!win._slvHooked) {
    win._slvHooked = true;
    win.addEventListener("keydown", onKeyDown, true);
    try {
      tabmail.registerTabMonitor(tabMonitor);
    } catch (e) {}
  }
  for (const tab of tabmail.tabInfo || []) {
    hookTab(tab);
  }
}

function unhookWindow(win) {
  for (const a3 of about3Panes(win)) {
    if (a3._slvOnChange) {
      a3.removeEventListener("folderURIChanged", a3._slvOnChange);
      delete a3._slvOnChange;
    }
    for (const node of a3.document.querySelectorAll(`#${BAR_ID}, #${STYLE_ID}, dialog.slv-dialog`)) {
      node.remove();
    }
  }
  if (win._slvHooked) {
    win.removeEventListener("keydown", onKeyDown, true);
    try {
      win.document.getElementById("tabmail")?.unregisterTabMonitor(tabMonitor);
    } catch (e) {}
    delete win._slvHooked;
  }
}

function start() {
  if (started) {
    return;
  }
  started = true;
  ExtensionSupport.registerWindowListener(LISTENER_ID, {
    chromeURLs: [MAIN_DOC],
    onLoadWindow(win) {
      hookWindow(win);
      win.setTimeout(() => hookWindow(win), 1500);
    },
  });
  mainWindows().forEach(hookWindow);
}

var searchListView = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    return {
      searchListView: {
        async enable() {
          const supported =
            Services.prefs.getDefaultBranch("").getPrefType(PREF) ==
            Services.prefs.PREF_BOOL;
          if (supported) {
            Services.prefs.setBoolPref(PREF, true);
          }
          return supported;
        },
        async setFilters(list) {
          filters = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : [];
          start();
          refreshAll();
        },
        onFiltersChanged: new ExtensionCommon.EventManager({
          context,
          name: "searchListView.onFiltersChanged",
          register(fire) {
            changeListeners.add(fire);
            return () => changeListeners.delete(fire);
          },
        }).api(),
      },
    };
  }

  // Wyłączenie lub odinstalowanie wtyczki przywraca widok domyślny i zdejmuje pasek filtrów.
  onShutdown(isAppShutdown) {
    if (isAppShutdown) {
      return;
    }
    Services.prefs.clearUserPref(PREF);
    if (started) {
      started = false;
      ExtensionSupport.unregisterWindowListener(LISTENER_ID);
      mainWindows().forEach(unhookWindow);
    }
    filters = [];
  }
};
