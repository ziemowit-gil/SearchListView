/* global ExtensionCommon, Services */
"use strict";

const PREF = "gloda.show_as_list_by_default";

var searchListView = class extends ExtensionCommon.ExtensionAPI {
  getAPI() {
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
      },
    };
  }

  // Wyłączenie lub odinstalowanie wtyczki przywraca widok domyślny.
  onShutdown(isAppShutdown) {
    if (!isAppShutdown) {
      Services.prefs.clearUserPref(PREF);
    }
  }
};
