# SearchListView

Mała wtyczka do Betterbirda. Wyniki wyszukiwania globalnego otwierają się od razu jako zwykła lista wiadomości, a nie w widoku fasetowym (filtry z lewej, kilka „kart” wyników na środku i link „Wyświetl wyniki jako listę”).

Autor: ZG

Część zestawu [MyBirdSimpleConfig](https://github.com/ziemowit-gil/MyBirdSimpleConfig).

## Co robi

Betterbird ma ukryte ustawienie `gloda.show_as_list_by_default`. Gdy jest włączone, wyszukiwanie z paska u góry, z szybkiego filtra i z książki adresowej otwiera kartę z listą wiadomości: z kolumnami, sortowaniem i panelem podglądu, tak jak zwykły folder.

Wtyczka włącza to ustawienie przy starcie programu. Po jej wyłączeniu lub odinstalowaniu ustawienie wraca do wartości domyślnej, czyli do widoku fasetowego.

To samo da się zrobić ręcznie w edytorze konfiguracji (Ustawienia → Ogólne → Edytor konfiguracji), ustawiając `gloda.show_as_list_by_default` na `true`. Wtyczka jest po to, żeby nie trzeba było tego pamiętać ani powtarzać na kolejnych komputerach.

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

Wtyczka używa Experiment API, więc przy instalacji program pokaże prośbę o pełny dostęp. Kod, który z niego korzysta, to jeden krótki plik: [api/implementation.js](api/implementation.js).

Karty wyszukiwania otwarte przed instalacją zostają w starym widoku. Nowe wyszukiwania otwierają się już jako lista.

## Odinstalowanie

Dodatki i motywy → SearchListView → Usuń. Widok fasetowy wraca przy następnym wyszukiwaniu.

## Pliki

| Plik | Rola |
| --- | --- |
| `manifest.json` | opis wtyczki |
| `background.js` | wywołuje włączenie ustawienia przy starcie |
| `api/schema.json` | definicja Experiment API |
| `api/implementation.js` | ustawia i przywraca `gloda.show_as_list_by_default` |
| `build.sh` | pakuje wtyczkę do `searchlistview.xpi` |

## Licencja

[MIT](LICENSE)
