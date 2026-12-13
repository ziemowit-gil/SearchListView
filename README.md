# SearchListView

Mała wtyczka do Betterbirda. Wyniki wyszukiwania globalnego otwierają się od razu jako zwykła lista wiadomości, a nie w widoku fasetowym (filtry z lewej, kilka „kart” wyników na środku i link „Wyświetl wyniki jako listę”).

Autor: ZG

Część zestawu [MyBirdSimpleConfig](https://github.com/ziemowit-gil/MyBirdSimpleConfig).

## Co robi

Betterbird ma ukryte ustawienie `gloda.show_as_list_by_default`. Gdy jest włączone, wyszukiwanie z paska u góry, z szybkiego filtra i z książki adresowej otwiera kartę z listą wiadomości: z kolumnami, sortowaniem i panelem podglądu, tak jak zwykły folder.

Wtyczka włącza to ustawienie przy starcie programu. Po jej wyłączeniu lub odinstalowaniu ustawienie wraca do wartości domyślnej, czyli do widoku fasetowego, a pasek filtrów znika.

To samo da się zrobić ręcznie w edytorze konfiguracji (Ustawienia → Ogólne → Edytor konfiguracji), ustawiając `gloda.show_as_list_by_default` na `true`. Wtyczka jest po to, żeby nie trzeba było tego pamiętać ani powtarzać na kolejnych komputerach.

## Zapisane filtry wyszukiwania

Na liście wyników nad wiadomościami pojawia się pasek z kryteriami: tekst, Nieprzeczytane, Z gwiazdką, Z załącznikiem, etykieta, okres i konto. Każda zmiana od razu odświeża listę w tej samej karcie.

- **Zapisz filtr** otwiera małe okno z nazwą, przypięciem do paska i skrótem. Enter zapisuje, Esc anuluje.
- Przypięte filtry są widoczne jako pigułki nad listą wiadomości w każdym folderze. Kliknięcie uruchamia wyszukiwanie.
- **Filtry** otwiera pełną listę: uruchomienie, edycja nazwy, przypięcia i skrótu, zmiana kolejności, usuwanie z cofnięciem oraz „Nowe wyszukiwanie”.
- Po zmianie kryteriów załadowanego filtra pojawia się „Aktualizuj filtr” obok „Zapisz jako nowy”.
- `Ctrl+Alt+1` do `Ctrl+Alt+9` uruchamia filtr z przypisanym numerem (na macOS fizyczne klawisze Control i Option).
- Eksport i import filtrów w pliku JSON są w opcjach wtyczki.

Wyszukiwanie z tekstem korzysta z indeksu globalnego Betterbirda, a kryteria zawężają jego wyniki (indeks zwraca najwyżej tyle wiadomości, ile wynosi `mailnews.database.global.search.msg.limit`, domyślnie 1000). Wyszukiwanie bez tekstu przegląda foldery kont, z pominięciem Kosza, Niechcianych, Szablonów i Wychodzących, i zwraca najwyżej 5000 wiadomości.

Filtry leżą w `browser.storage.local` pod kluczem `savedFilters`. Jeden filtr wygląda tak:

```json
{
  "id": "0b7c…",
  "name": "Faktury do opłacenia",
  "query": "faktura",
  "criteria": {
    "unreadOnly": true,
    "starredOnly": false,
    "hasAttachment": true,
    "tags": ["$label1"],
    "dateRange": { "days": 30 },
    "scope": ["account2"]
  },
  "sortOrder": { "type": 18, "order": 2 },
  "pinned": true,
  "shortcutIndex": 1,
  "createdAt": "2026-12-13T21:00:00.000Z",
  "lastUsedAt": null
}
```

`tags` to klucze etykiet Betterbirda, `scope` to klucze kont (pusta lista oznacza wszystkie), `sortOrder` to typ i kierunek sortowania listy z chwili zapisu.

## Wymagania

- Betterbird z ustawieniem `gloda.show_as_list_by_default`. Sprawdzone na wersji 153.9.0esr-bb15.
- W programie bez tego ustawienia wtyczka nic nie zmienia i zapisuje ostrzeżenie w konsoli błędów.

## Instalacja

1. Zbuduj plik wtyczki:

   ```bash
   ./build.sh
   ```

2. W Betterbirdzie otwórz Dodatki i motywy, kliknij koło zębate i wybierz „Zainstaluj dodatek z pliku…”.
3. Wskaż `searchlistview.xpi`.

Wtyczka używa Experiment API, więc przy instalacji program pokaże prośbę o pełny dostęp. Kod, który z niego korzysta, jest w jednym pliku: [api/implementation.js](api/implementation.js).

Karty wyszukiwania otwarte przed instalacją zostają w starym widoku. Nowe wyszukiwania otwierają się już jako lista.

## Odinstalowanie

Dodatki i motywy → SearchListView → Usuń. Widok fasetowy wraca przy następnym wyszukiwaniu.

## Pliki

| Plik | Rola |
| --- | --- |
| `manifest.json` | opis wtyczki |
| `background.js` | włącza ustawienie przy starcie i trzyma zapisane filtry w `storage.local` |
| `options.html`, `options.js` | eksport i import filtrów |
| `api/schema.json` | definicja Experiment API |
| `api/implementation.js` | ustawia `gloda.show_as_list_by_default`, rysuje pasek filtrów i uruchamia wyszukiwanie |
| `build.sh` | pakuje wtyczkę do `searchlistview.xpi` |

## Licencja

[MIT](LICENSE)
