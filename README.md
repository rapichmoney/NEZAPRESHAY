# Яндекс Музыка · UNCENSORED

Подмена песен в установленной Яндекс Музыке. Установи один раз, затем открывай Музыку привычным ярлыком.

**[Скачать EXE](https://github.com/rapichmoney/YandexMusic-SongPatch/releases/latest/download/YandexMusic-UNCENSORED.exe)** → запустить → включить трек.

Нужен официальный клиент Windows. Проверены сборки 5.129.0 и 5.130.1. EXE и архив клиента не переписываются.

В нижнем плеере рядом с названием появляется **UNCENSORED**, когда для трека подтверждена подмена аудио. Версия из Microsoft Store (WindowsApps) исключена из установки.

С версии 0.1.6 первый запуск устанавливает модуль в `%LOCALAPPDATA%\YandexMusicSongPatch\installed`. Обычные ярлыки рабочего стола, «Пуска» и панели задач, ссылки `yandexmusic://` и существующая автозагрузка перенаправляются через UNCENSORED. Скачанный файл после установки не нужен. Удаление — через «Установленные приложения» Windows; исходные настройки восстанавливаются.

Прямой запуск исходного EXE из папки Яндекса обходит эту интеграцию. Новый ярлык вне проверяемых папок и обновлённая сборка клиента могут потребовать повторного запуска установщика. Выключенная автозагрузка сама не включается.

## Видео работы

**Хочешь такой же текст поверх Музыки? [Скачай OSTROVOK](https://github.com/rapichmoney/OSTROVOK).** Он показывает слова песни и подсвечивает их в такт. Устанавливается отдельно от UNCENSORED.

[![Подсветка слов в OSTROVOK](docs/images/read-along.gif)](https://github.com/rapichmoney/OSTROVOK)

С версии 0.1.4 EXE сам проверяет обновления в GitHub Releases и сверяет SHA-256 перед заменой. При ошибке сети запускает текущую версию. Для перехода с 0.1.3 один раз скачай новый EXE.

[![Яндекс Музыка, OSTROVOK и UNCENSORED 0.1.3](docs/images/demo-preview.jpg)](https://github.com/rapichmoney/YandexMusic-SongPatch/releases/download/v0.1.3/UNCENSORED-OSTROVOK-demo.mp4)

**[Смотреть видео со звуком](https://github.com/rapichmoney/YandexMusic-SongPatch/releases/download/v0.1.3/UNCENSORED-OSTROVOK-demo.mp4)** — Anacondaz «Мама, я люблю», участок **0:14–0:30**. В кадре — Яндекс Музыка, подсветка слов в OSTROVOK и **UNCENSORED 0.1.3**. Данные профиля размыты.

## Что происходит

| Действие | Результат |
|---|---|
| Запустить EXE | Открывается установленная Музыка с подменой |
| Включить трек из каталога | MP3 играет в штатном плеере |
| Открыть профиль → UNCENSORED | Статус, версия и ссылка на GitHub |
| Источник недоступен | Продолжает работать запись Яндекса |

Вход и запросы к Яндексу выполняет официальный клиент. Пароль и токен проекту не нужны. OSTROVOK на видео — отдельное приложение для текста песен.

[Устройство, ограничения и сборка](docs/DETAILS.md) · [Проверки](QA.md)

## Спасибо авторам

[Iakovyt](https://github.com/Iakovyt) — за [Yandex-Music-UnCensored](https://github.com/Iakovyt/Yandex-Music-UnCensored) и [каталог данных](https://github.com/Iakovyt/Yandex-Music-UnCensored-Data). [OSTROVOK](https://github.com/rapichmoney/OSTROVOK) — текст песен на видео.

Неофициальный проект. Аудиофайлы в EXE не входят; наличие записи и её содержание зависят от внешнего каталога.
