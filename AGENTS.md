# AGENTS.md

Сервис «Запись на звонок» (упрощённый Cal.com). Продуктовый сценарий и правила слотов: `README.md`. Продолжение [первого проекта](https://github.com/JuliaStrelkova/ai-for-developers-project-386): код перенесён оттуда, история коммитов и тикеты остались там.

## Команды

Все инструменты и версии в `mise.toml`, работаем только через mise.

- `mise install && mise run setup`: инструменты, зависимости, git-хуки (hk)
- `mise run dev`: backend :8080 и frontend :5173 как daemons. `mise daemons status|logs|stop`
- `mise run check`: все проверки, то же, что CI (`hk check --all`). Перед коммитом зелёный.
- `mise run lint` / `mise run fix`: линтеры (golangci-lint, oxlint, oxfmt, arbitre) / автофиксы
- `mise run test`: Go-тесты. Один тест: `go -C backend test ./internal/server -run TestHealth`
- `mise run test:e2e`: Playwright e2e на prod-сборке фронта (`frontend/e2e/`). Один тест: `pnpm --dir frontend exec playwright test -g "<имя>"`
- `mise run build`: Go-бинарь + `tsc` и `vite build`
- `mise run gen`: перегенерировать код из контракта

## Устройство

Contract-first: `api/main.tsp` (TypeSpec) — единственный источник API.

```
api/main.tsp ─tsp─> api/openapi.yaml ─ogen──> backend/internal/api/oas_*_gen.go  (сервер, роутер, валидация)
                                     └orval─> frontend/src/api/generated/      (TanStack Query хуки, fetch)
```

- `backend/`: Go, `net/http` без фреймворка. Логика в `internal/server`: реализует сгенерённый `api.Handler`. `cmd/server` запускает сервер (порт из `PORT`, по умолчанию 8080).
- `frontend/`: React + Vite + Mantine. В dev Vite проксирует `/api` на backend.
- Прод: один контейнер из `Dockerfile`. Go-сервер раздаёт сборку фронта из `STATIC_DIR` (в dev не задан). Версии инструментов в `Dockerfile` держи равными `mise.toml`.
- Автотриаж: `.github/workflows/triage.yml` разбирает новые issue. Готовый тикет создавай сразу с меткой (`gh issue create --label ready-for-agent`): метку, добавленную позже, автотриаж не увидит.
- Авторевью: `.github/workflows/review.yml` проверяет каждый PR по `REVIEW.md` и связанному issue, до 5 запусков на PR. Критерии берутся из `main`: правка `REVIEW.md` действует после мержа.
- Аудит: `.github/workflows/audit.yml` раз в неделю проверяет контейнер из `main` через Lighthouse, агент заводит issue с меткой `audit`. Lighthouse закреплён в `.github/audit/`.
- Деплой: сервис `call-booking` на Render собирается из ветки `main` первого проекта (`ai-for-developers-project-386`), пуш в этот репозиторий его не обновляет. Управление через MCP `render` (`.mcp.json`). Каждый деплой стирает данные: они в памяти.
- Агент в GitHub: комментарий `/claude <задача>` запускает `.github/workflows/claude.yml`. Описание и ограничения: README, «Агент в GitHub». Команды, разрешённые агенту: `.github/claude/settings.json`; новую команду для него добавляй туда.
- Fetch-клиент orval **не бросает** исключение на не-2xx: проверяй `res.status`, а не `isError`.

## Правила

- Сгенерённое (`api/openapi.yaml`, `backend/internal/api/oas_*`, `frontend/src/api/generated/`) руками не править. Меняй `api/main.tsp` → `mise run gen` → коммить вместе. Шаг `generated` в check ловит расхождение.
- Правила линтеров не отключать. Исключение должно быть узким (путь + правило), с причиной, и только по решению человека.
- Коммиты: [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `ci:`, `docs:`, `test:`, `refactor:`). Проверяет хук commit-msg и CI.
- Коммит ссылается на тикет в теле: `Closes #N`, если закрывает его, иначе `Refs #N`. Нет тикета — сначала заведи (см. Issue tracker).
- Описание PR — по шаблону `.github/pull_request_template.md`, все разделы заполнены: проверки (команды, ссылки на прогоны, проверенный SHA), риск, откат. Пиши только то, что действительно запускал.
- Релизы ведёт release-please: из Conventional Commits в `main` он держит открытым release-PR с версией и `CHANGELOG.md`. Мерж release-PR = релиз. Версию и CHANGELOG руками не править.
- `.github/workflows/hexlet-check.yml` не трогать и не переименовывать репозиторий.

## Agent skills

### Issue tracker

Issues и specs живут в [GitHub Issues этого репо](https://github.com/JuliaStrelkova/ai-for-developers-project-387/issues) (`gh` CLI). Исходная спецификация: [issue #1 первого проекта](https://github.com/JuliaStrelkova/ai-for-developers-project-386/issues/1). See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` в корне (создаются лениво). ADR 0001–0005 приняты в первом проекте и действуют здесь. See `docs/agents/domain.md`.
