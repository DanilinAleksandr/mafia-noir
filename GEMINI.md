# GEMINI.md — контекст проекта «Mafia-noir»

Веб-игра «Мафия» для компании друзей за общим столом: каждый видит роль и ходит со своего телефона, вся логика на сервере.

- **Статус:** проект полностью реализован и задеплоен на Cloudflare Workers (`https://mafia-noir.danilin.workers.dev`) через GitHub Actions (автодеплой на push в `main`). Текущая работа — багфиксы, надёжность живых партий и полировка.
- **Язык:** общение, документация, комментарии и тексты ошибок — по-русски; идентификаторы в коде — английские.
- **Стек без платных сервисов:** monorepo npm workspaces (`packages/*`), `D:\mafia_web`, ветка `main`. Node `>=22.12` (CI: Node 24), TS 7, Vitest 5, Vite 8, React 19, Tailwind 4, Framer Motion 14, GSAP 3, Wrangler 4, `@cloudflare/vitest-plugin`. Пакеты экспортируют исходники (`main: src/index.ts`).

## Архитектура и карта файлов

| Пакет | Роль | Тесты |
|---|---|---:|
| `@mafia/engine` | Чистая логика (JSON state, seed RNG), без браузера и Cloudflare | 289 (14) |
| `@mafia/protocol` | Сообщения (`PROTOCOL_VERSION = 3`), коды закрытия, настройки, валидация | 16 (1) |
| `@mafia/server` | Worker `mafia-noir`: `/api/*` + статика, DO `Room` и `Gate` | 137 (3) |
| `@mafia/web` | Vite + React PWA, сцены GSAP/видео, синтез звука Web Audio | 112 (7) |

```text
packages/engine/src/   types, rng, roles, config, composition, state, flow, night, day,
                       win, view, game, cityEvents, index
packages/engine/test/  helpers (Sim, findLeaks), invariants (400 партий), roles-*
packages/protocol/src/ messages, errors, settings, validate, codes, index
packages/server/       wrangler.jsonc (assets → ../web/dist, run_worker_first: ["/api/*"])
  src/index.ts         POST /api/rooms, GET /api/rooms/:code, .../ws, /api/debug (__DEV__)
  src/room.ts          DO комнаты (SQLite, WebSocket Hibernation, будильник)
  src/state.ts         RoomState (ROOM_STATE_VERSION = 4), LIMITS_SERVER
  src/game-view.ts     стадия, состав без владельцев, личные сцены (personalScenes)
  src/gate.ts          лимит создания комнат (6/10 мин, 30/сут с IP; 120/ч, 600/сут всего)
  src/crypto.ts        PBKDF2 (10 000 итераций), SHA-256 токены
  src/debug-page.ts    отладочная страница (только при __DEV__)
  tools/bot.ts,bots.ts боты для тестов, e2e и ручных прогонов
packages/web/
  public/sw.js         SW (mafia-shell-v6, cache-first /assets/* с проверкой MIME)
  public/_headers      CSP и Cache-Control (/assets/*, index.html, sw.js, manifest)
  src/App.tsx,main.tsx lazy-роуты, ErrorBoundary, vite:preloadError (cooldown 15 с)
  src/net/             config, api, connection (RoomConnection), pending, session
  src/store/           roomStore (заметки/метки, pendingReadyStep), context
  src/presenter/       digest, presenter (EventPresenter), PresenterHost, renderers
  src/components/      TableStage, MyCardDock, HoloCard, NewspaperCard, RoleCard, UI-кит
  src/screens/         Home, CreateRoom, JoinRoom, Lobby, RoomScreen, RolesPage, GuidePage
    settings/          SettingsSheet, SettingsSummary, presets
    game/              GameScreen, NightPanel, DayPanels, DecisionPanel, SyncPanel,
                       FinalPanel, NarratorScreen
  src/scenes/          registry (lazy), clock, SceneStage, useSceneTimeline, audio/sfx.ts,
                       deck/DeckScene, morning/TableMorningScene, cinema/, fx/
  src/dev/ScenesLab    витрина /dev/scenes (только import.meta.env.DEV)
  src/assets/          cards/ (29 .webp + .cut.webp + back.webp), cinema/ (5 .mp4),
                       table/ (granite + casino/marble/mahogany: day/night/empty, видео)
scripts/check-bundle.mjs  проверка прод-бандла Worker и клиента (без dev-страниц)
```

## Команды и проверки

```text
npm run dev                   # :8787 (wrangler dev) + :5173 (Vite)
npm run dev:server | dev:web  # раздельный запуск
npm run typecheck             # tsc --noEmit во всех пакетах
npm test                      # 554 теста (engine 289, protocol 16, server 137, web 112)
npm run test:engine | test:protocol | test:server | test:web
npm run build                 # сборка клиента в packages/web/dist
node scripts/check-bundle.mjs # dry-run Worker + запрет /api/debug и /dev/scenes
npm run e2e | screens | scene-shots   # Playwright (channel: 'chrome')
npm run bots [-- --url URL --join КОД --password 1234 --count N]
```

- **Деплой (`.github/workflows/deploy.yml`):** push/PR → `typecheck`, `build`, `npm test`, `check-bundle.mjs`; push в `main` → `wrangler deploy` (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
- **Откат (`.github/workflows/rollback.yml`):** `workflow_dispatch` с regex-проверкой `version_id` (`^([0-9a-fA-F][0-9a-fA-F-]*)?$`).
- Dev-инструменты: `http://127.0.0.1:8787/api/debug` (`wrangler dev`), `/dev/scenes` (`vite`).

## Ключевые механики

- **29 ролей (`ROLE_IDS`):**
  - 17 красных: `commissioner`, `detective`, `patrol`, `journalist`, `hobo`; `doctor`, `bodyguard`, `priest`, `hero`, `witch`; `hunter`, `mayor`, `judge`, `cupid`, `magician`, `sniper`; `civilian`.
  - 6 чёрных: `mafia`, `don`, `lawyer`, `blackmailer`, `consigliere`, `poisoner`.
  - 6 нейтральных: `maniac`, `arsonist`, `mistress` (по умолчанию `red` через `mistressMode`), `jester`, `survivor`, `bomber` («Живая мина»).
- **По умолчанию (`defaultRoomSettings`):** набор «Классика» (`don`/`commissioner`/`doctor` обязательны, `maxKillers: 1`, `display: 'stealth'`, `tableTheme: 'auto'`, `timers.discussion: 45`, `cityEventsChance: 15`).
- **30 городских событий (`CITY_EVENT_IDS`):** категории `info`, `vote`, `night` — стопка газет №1–30 со свайпом (`NewspaperCard`).
- **3 режима показа:** `stealth` (личные сцены без ролей и проверок/Бомжа; ручной `preset` скрыт от игроков), `open` (состав без владельцев), `cinema` (состав + личные сцены с ролью действовавшего).
- **Стадии сервера:** `night` → `decision` → `morning` (`sync`, 25 с) → `discussion` → `day` → `evening` (`sync`, 25 с) → `ended`.
- **Стол, PWA, сеть, звук:**
  - 4 темы стола (`granite`, `casino`, `marble`, `mahogany` + `auto`); роль по тапу (`MyCardDock`); раздельные карточки ночных ходов, инлайн-метки игроков днём.
  - `RoomConnection`: `PING_MS = 25_000`, `PONG_TIMEOUT_MS = 5_000`, probe-`ping` на `visibilitychange`/`online`/`pageshow`/`reconnectNow()` и таймауте `request()`. `HELLO_TIMEOUT` (`1013`) → retry; `4000` без `lastError` → `BAD_MESSAGE` (токен не стирается; `KICKED` только для `4001`).
  - `RoomStore`: `inFlightReadyStep` / `retryReadyStep`, `autoReadyNarrator` на реконнекте, временный `#p=` в `sessionStorage` (`mafia.invitePwd.<code>`).
  - `sfx.ts`: синтез Web Audio (`OfflineAudioContext` → `AudioBuffer`), без Howler и аудиофайлов.

## Жёсткие инварианты

1. **Авторитетный сервер и приватность:** клиент получает только `viewFor(state, playerId)` и проекции событий. Убийца скрыт всегда (вкл. Охотника/Подрывника). `seeAll` — только участнику вне `room.players`.
2. **Идентификаторы:** id ролей не пересекаются с id команд, причин смерти и стадий (защита тестов на утечки).
3. **Отравитель + Доктор в Ночь 1:** вылеченная цель остаётся в `s.poisoned` с `neutralized: true` (нет утечки мафии на 2-ю ночь) и пропускается в `delayedPoison`.
4. **`ROOM_STATE_VERSION = 4`:** новые поля в `RoomState` (как `pausedAt`) — опциональные и обратно совместимые; версию не поднимать без крайней необходимости (несовпадение удаляет активные комнаты).
5. **Транзакции `room.ts`:**
   - состояние операции (`dirty`, `roomTouched`, `gameTouched`, `events`, `welcome`) — только в локальном `Tx`;
   - мутации `this.room` + `commit()`/`fail()` — внутри `withLock` (без вложенных вызовов);
   - криптография (`verifyPassword`, `hashToken`, `hashPassword`) — строго **до** `withLock`;
   - при 0 онлайн в игре фиксируется `pausedAt`, при возврате первого игрока дедлайны сдвигаются без синхронного `maybeOpenGate`;
   - `setWebSocketAutoResponse('ping', 'pong')` отвечает без пробуждения DO.
6. **Лимиты под 8–15 игроков за одним Wi-Fi (`LIMITS_SERVER`):** `attemptsPerIp: 15`, `attemptsPerRoom: 30` (окно/бан 10 мин; `registerFailure` возвращает `Math.min(roomLeft, ipLeft)`), `authInFlightPerIp: 8`, `authInFlightPerRoom: 12`, `maxUnauthSocketsPerIp: 20`, `maxSockets: 60`, `helloTimeoutMs: 15_000` (`1013`), `rateCount: 40/10 с` (`RATE_LIMITED` возвращает `re`).
7. **Прод-бандл:** `/api/debug` (`__DEV__`) и `/dev/scenes` (`import.meta.env.DEV`) не попадают в сборку (`node scripts/check-bundle.mjs`).

## Особенности окружения

- **Windows / PowerShell 5.1:** без `&&`/`||` (через `;` и `$LASTEXITCODE`). Деплой — только через GitHub Actions.
- **Cloudflare Workers (free tier):** SQLite DO, 100k записей/день (~350/партию из 10 игроков), 10 мс CPU (PBKDF2 10 000 ≈ 4 мс). В песочнице для `check-bundle.mjs` можно задать `XDG_CONFIG_HOME` и `WRANGLER_LOG_PATH`.
- **HTTP vs HTTPS:** по HTTP в LAN нет Web Share API, Clipboard и Service Worker (PWA только по HTTPS).
- **iOS Safari:** `AudioContext` уходит в `suspended`/`interrupted` → проверять `ctx.state !== 'running'`, звать `resume()` синхронно в user gesture, не снимать unlock-слушатели навсегда; для видео нужны `playsInline` и `muted`-fallback.
- **Прокси:** для локальных адресов нужен `NO_PROXY=127.0.0.1,localhost`.

## Недавние коммиты

- `263e63a` — волна A аудита: retry `alarm()`, single-flight PBKDF2 и освобождение `authInFlight` до лока, `tx.byes`/`tx.chats` после `storage.put`, `badFrames`→`onSocketGone`, `Origin` на `POST /api/rooms`, `poison` в `truceNight`, детерминизм `soloOnlyMode`, `inFlightReadyStep`/`retryReadyStep`, `no-cache` для SPA, `ExecutionCard`, `MyCardDock`, `useRef`-гарды, чистка `import-cards.mjs`.
- `a7c7040` — `LocalErrorBoundary` `overlay` + reload, ожидание `AudioContext.resume()`, сохранение `history.state`.
- `4fe34fc` — волна 2 аудита: `soloOnlyMode`, `neutralized` при смерти цели, `twoVersions` с пресетом, `legacyCopy`, `router` `__mafiaDepth`.
- `754b548` — волна 1 аудита: `ally`, `open` без ролей в сценах, `scheduleAlarm`, `Object.hasOwn`, `verifiedPasswordDigest`, `LocalErrorBoundary`.
- `d8748a8` — 2-й аудит: `dropDeadSocket`, `dousedShown`, альбомный `DeckScene`, `pausedAt` при `ghostVote`, `wiretap.ts`.
