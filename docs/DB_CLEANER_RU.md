# Очистка PostgreSQL утилитой на C++

`ksapi-db-cleaner` — отдельная административная утилита на C++17 и libpq. Она принимает **одно выражение** вида `таблица WHERE условие`. Условие определяет оператор: приложение не может самостоятельно решить, какие оплаченные заказы или записи истории больше не нужны.

```bash
ksapi-db-cleaner "sessions WHERE expires_at < now()"
ksapi-db-cleaner --apply "sessions WHERE expires_at < now()"
```

Первый запуск только показывает число совпадений; второй физически удаляет найденные строки. По умолчанию схема — `public`. Можно указать `public.sessions WHERE ...`. Полный `DELETE FROM`, SQL-комментарии и несколько SQL-команд не принимаются. Скобки, сравнения, `AND`/`OR`, `IN`, `IS NULL`, интервалы времени и подзапросы PostgreSQL поддерживаются. В подзапросах явно указывайте схему таблицы, например `public.orders`.

Утилита выполняет только выбранное условие, не запускается вместе с API/worker и не добавляет автоматическое расписание очистки. При разработке удаления проверяются на отдельной тестовой PostgreSQL; production-данные не очищаются.

## Запуск через Docker / Colima

Из корня checkout репозитория соберите утилиту:

```bash
docker compose --project-name ksapi --env-file .env \
  -f docker-compose.yml -f tools/db-cleaner/compose.yml build db-cleaner
```

Предпросмотр:

```bash
docker compose --project-name ksapi --env-file .env \
  -f docker-compose.yml -f tools/db-cleaner/compose.yml \
  run --rm --no-deps db-cleaner "sessions WHERE expires_at < now()"
```

Применение того же условия:

```bash
docker compose --project-name ksapi --env-file .env \
  -f docker-compose.yml -f tools/db-cleaner/compose.yml \
  run --rm --no-deps db-cleaner --apply "sessions WHERE expires_at < now()"
```

Замените `ksapi` на точное имя существующего Compose-проекта, если оно отличается. `--no-deps` не запускает PostgreSQL, API, миграции или worker: база должна уже работать. Отдельный профиль `maintenance` включается явным запуском сервиса `db-cleaner`; обычный запуск приложения его не запускает. Контейнер получает только `DATABASE_URL` из выбранного `.env`. Внутри сети Compose корректен адрес БД `postgres:5432`.

Команды выполняются в checkout с исходниками утилиты. Архив обычного автодеплоя содержит только конфигурацию приложения и не устанавливает этот инструмент на сервер автоматически.

Если образ собран отдельно, его также можно запустить в существующей Docker-сети:

```bash
docker build -t ksapi-db-cleaner tools/db-cleaner
docker run --rm --network ksapi_default --env DATABASE_URL \
  ksapi-db-cleaner "sessions WHERE expires_at < now()"
```

В этом варианте `DATABASE_URL` должен быть заранее установлен в окружении терминала. Не подставляйте пароль в аргументы запуска. Сеть `ksapi_default` должна соответствовать вашему приложению.

## Сборка без Docker

Зависимости: C++17-компилятор, CMake 3.16+ и заголовки/библиотека PostgreSQL libpq.

Ubuntu/Debian:

```bash
sudo apt-get update
sudo apt-get install -y g++ cmake make libpq-dev
cmake -S tools/db-cleaner -B tools/db-cleaner/build \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
cmake --build tools/db-cleaner/build --parallel 2
```

macOS с Homebrew:

```bash
brew install cmake libpq
cmake -S tools/db-cleaner -B tools/db-cleaner/build \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF \
  -DPostgreSQL_ROOT="$(brew --prefix libpq)"
cmake --build tools/db-cleaner/build --parallel 2
```

Готовая программа: `tools/db-cleaner/build/ksapi-db-cleaner`. Передайте строку подключения через `DATABASE_URL` или стандартные механизмы libpq внутри этой строки (`service=...`, `sslmode=verify-full` и т. п.). Нативная программа сама не загружает `.env` и не исполняет его как shell-скрипт. При подключении с Mac к локальному Docker используйте опубликованный PostgreSQL-порт, например `127.0.0.1:55432`, а не контейнерное имя `postgres`.

Для ввода строки подключения без записи в историю shell, в Bash/Zsh:

```bash
printf 'DATABASE_URL: '
read -rs DATABASE_URL
printf '\n'
export DATABASE_URL
tools/db-cleaner/build/ksapi-db-cleaner "sessions WHERE expires_at < now()"
```

## Управление удалением

| Параметр | Поведение |
| --- | --- |
| Без флагов / `--dry-run` | SELECT в транзакции `READ ONLY`, затем откат; DELETE не выполняется. |
| `--apply` | Выбор и блокировка строк, DELETE этого же набора и COMMIT в одной транзакции. |
| `--max-rows 1000` | Максимум совпадений. При превышении откатывается весь запуск, а не удаляются первые 1000. Допустимо 1–1 000 000. |
| `--expect-rows 12` | Требовать ровно 12 совпадений; при изменении количества ничего не удалять. Допустим ноль. |
| `--allow-related` | Разрешить существующие в БД `ON DELETE CASCADE/SET NULL/SET DEFAULT` и пользовательские DELETE-триггеры/правила. |
| `--timeout-ms 30000` | Таймаут каждого SQL-оператора; ожидание блокировки ограничено меньшим из этого значения и 5 секунд. |
| `--expression-file cleanup.sql` | Прочитать одно выражение из UTF-8-файла размером до 64 КиБ. Удобно для сложных кавычек. |

Пример результата:

```json
{"mode":"dry-run","table":"public.sessions","matched_rows":12,"deleted_rows":0,"related_actions":[]}
```

Для применения после такого предпросмотра:

```bash
ksapi-db-cleaner --apply --max-rows 100 --expect-rows 12 \
  "sessions WHERE expires_at < timestamp with time zone '2026-11-01 00:00:00+00'"
```

Предпросмотр и применение — разные подключения и разные моменты времени. `--expect-rows` проверяет количество, а не идентичность строк между запусками. Для воспроизводимого отбора используйте фиксированный cutoff или явные ID. Внутри **одного** применения условие вычисляется один раз: удаляются выбранные и заблокированные строки, а не новый набор, полученный повторным вычислением условия.

Для таблиц со связанными изменениями предпросмотр выводит `related_actions`. Без `--allow-related` применение непустого отбора на такой таблице отклоняется, даже если конкретные выбранные строки сейчас не имеют дочерних записей. Это консервативная проверка структуры. С флагом выполняются обычные правила PostgreSQL; число связанных удалений/изменений не входит в `matched_rows`, `deleted_rows` или `--max-rows`. Флаг не отключает ограничения `RESTRICT`/`NO ACTION`.

Ошибки внешних ключей, в том числе отложенные до COMMIT, откатывают транзакцию. Если связь оборвалась во время COMMIT, результат может быть неизвестен — программа вернёт отдельный код, и перед повтором нужно проверить БД. Таймаут не означает гарантированный конец всего запуска за указанное время: он действует на каждый SQL-оператор.

Коды завершения: `0` — успешный предпросмотр/удаление; `2` — неверные параметры или неподдерживаемая таблица; `3` — ограничение количества/связанных изменений; `4` — подключение или ошибка PostgreSQL; `5` — неизвестный результат COMMIT; `1` — непредвиденная локальная ошибка. Секреты, значения строк, само условие и исходные сообщения PostgreSQL в вывод не включаются.

Поддерживаются обычные таблицы с ASCII-именами без кавычек; таблицы с наследованием, партиции, представления и системные схемы исключены. Условие — **доверенный административный SQL**, а не песочница для запросов посетителей. Используйте условия без побочных эффектов: SQL-функции могут иметь собственные эффекты, в том числе вне БД. `READ ONLY` блокирует изменения обычных таблиц при предпросмотре, но не превращает произвольную функцию в безопасный код. Для предпросмотра нужны USAGE на схему и SELECT на таблицу. Для применения также нужны DELETE и UPDATE: PostgreSQL требует UPDATE для блокировки строк через `FOR UPDATE`. Используйте отдельную ограниченную роль, если инструмент делегируется другому оператору.

## Условия для таблиц этого приложения

Истёкшие сессии (worker уже очищает их регулярно):

```text
sessions WHERE expires_at < now()
```

Старые коды регистрации и восстановления пароля:

```text
registration_codes WHERE sent_at < now() - interval '1 day'
password_reset_codes WHERE sent_at < now() - interval '1 day'
```

Отправленные уведомления старше выбранного срока:

```text
notifications WHERE status = 'SENT' AND sent_at < now() - interval '90 days'
```

Для помеченных удалёнными ключей провайдера можно **посмотреть** отбор:

```text
upstream_credentials WHERE deleted_at IS NOT NULL AND deleted_at < now() - interval '90 days'
```

Эти строки сохраняются приложением для истории заказов, расхода, видео и клиентских ключей. Наличие `deleted_at` не означает, что строку уже можно физически удалить. База может запретить удаление, а `--allow-related` может привести к изменению связей. Не очищайте историю платежей, учёта расходов или события подтверждения транзакций только по возрасту: некоторые из них нужны для защиты от повторного зачисления. Срок хранения оператор выбирает отдельно.

Это физический DELETE, не перенос в корзину. Перед применением на production нужна пригодная к восстановлению резервная копия. Скрипт деплоя хранит только последний снимок: более поздний деплой может его заменить. После DELETE PostgreSQL обычно освобождает место для повторного использования через autovacuum; размер файлов на диске не обязан уменьшиться. Утилита не запускает блокирующий `VACUUM FULL`.

## Проверки и CI

CI содержит отдельный job **Build and test C++ database cleaner**: сборка C++17, unit-тесты разбора выражений, интеграционные проверки на отдельной PostgreSQL 16 и сборка Docker-образа. Публикация образов приложения зависит от успеха этого job. Тестовые удаления выполняются только в случайно именованной схеме тестовой БД.

Локальный прогон (нужны также Python 3 и `psql`):

```bash
cmake -S tools/db-cleaner -B tools/db-cleaner/build -DBUILD_TESTING=ON
cmake --build tools/db-cleaner/build --parallel 2
DB_CLEANER_TEST_DATABASE_URL='postgres://cleaner_test:cleaner-test-password@127.0.0.1:5432/db_cleaner_test' \
  ctest --test-dir tools/db-cleaner/build --output-on-failure
```

Строка выше относится к одноразовой тестовой БД. Без `DB_CLEANER_TEST_DATABASE_URL` интеграционный тест помечается как пропущенный; успешный unit-тест сам по себе не подтверждает удаление в PostgreSQL.
