# Local verification harness

## Daily rewards, moment receipt and manual water proof (mock only)

With operator-owned Vite on port 5173 (no backend is required), run:

```powershell
node scripts/browser/daily-rewards-water.mjs --validate
node scripts/browser/daily-rewards-water.mjs
```

The script intercepts every API/provider request, uses synthetic DTOs in two 360x780 Vietnamese contexts, and blocks unexpected requests. It exercises reward/EXP copy, a confirmed moment receipt while refetch is held, uncertain-post exact-session reconciliation without reposting, optional manual proof and partner review, and ledger provenance. Read the printed result JSON and inspect screenshots. This is UI/fault-injection evidence, not real Mongo accounting, provider delivery, or physical iPhone verification. Existing external Playwright tooling is required; no app dependency is installed.

Source is persistent here. Dependencies, screenshots and result JSON live outside the app, normally `%TEMP%\lw_pw`. No frontend dependency is added. This harness never starts or stops application servers, reads `.env`, or saves credentials/storage state/traces/HAR.

## Post-auth notification onboarding (production-build mock only)

After inspecting port ownership, use an operator-owned production preview on **loopback port 5175**; keep the existing Vite on 5173 untouched. No backend is needed. Build first so the production-only push capability guards are exercised without changing them:

```powershell
npm --prefix frontend run build
node frontend/node_modules/vite/bin/vite.js preview frontend --host 127.0.0.1 --port 5175 --strictPort
# In another terminal, from the repository root:
node frontend/tests/push/onboarding-browser.mjs --validate
$env:LW_UI_URL = 'http://127.0.0.1:5175'
node frontend/tests/push/onboarding-browser.mjs --local-mock-runtime
```

The fixture never starts/stops servers or uses API/Mongo/provider credentials. It blocks unknown API and external requests, replaces Notification/PushManager/service-worker APIs before app execution, and drives real login/register forms with synthetic responses. It checks 360×780 mobile and 1280×800 desktop: default permission requires a tap, “Để sau” survives navigation/focus/re-login, denied permission offers settings help, granted without an owned subscription still requires explicit enable, existing owned opt-in is not enrolled again, and an iOS user-agent receives Home Screen installation guidance. Inspect the printed `result.json` **and** screenshots; inputs are masked. Browser fixture failures are retained in separate evidence directories.

This proves mocked UI integration only—not native permission, physical iPhone compatibility, real service-worker registration, HTTPS/VAPID delivery, production performance or Mongo concurrency. iOS user-agent emulation in Chromium is not Safari. Negative assertions are bounded observations. Isolated auth/readiness/StrictMode/cross-tab policy and async-fence regressions run with `npm --prefix frontend run test:push`; those use VM/fake hooks rather than a browser renderer. Stop only the preview process you own after verification; leave Vite running.

## Discovery and bounded prefetch (production-build mock only)

Use the same owned loopback production preview on port 5175 described above,
with no API/Mongo process needed. Run sequentially, not alongside other browser
or API regression lifecycles:

```powershell
$env:LW_UI_URL = 'http://127.0.0.1:5175'
node frontend/tests/discovery/browser.mjs --local-mock-runtime
```

This fixture keeps Home/Friends discovery and outing deletion-boundary checks,
then controls idle callbacks to inspect the two selected route entry chunks in
couple/desktop and Friends/mobile shells. Data Saver and 3G gate scheduling;
hidden/offline transitions are applied after startup verification and before the
queued callback. A direct nonselected guide route remains available with prefetch
disabled. Promise concurrency, cancellation/unmount and StrictMode replay are
covered by `frontend/tests/prefetch/routes.cjs`, not claimed as browser checks.
Inspect `result.json` and screenshots under the printed temporary evidence path.
All sessions/APIs are synthetic; unknown API/external requests fail closed.
Chunk-entry observations are not total dependency bytes or a production speedup.
Stop only the preview you own and leave Vite 5173 running.

## Ledger and couple-comment history (production-build mock only)

Inspect ports4000/4001/5173/5175 first. With no API worker required, build and use only your own loopback production preview5175 as above; leave Vite5173 untouched. Existing external browser tooling is required, no dependency installation by this fixture:

```powershell
node scripts/browser/history-pages.mjs --validate
$env:LW_UI_URL = 'http://127.0.0.1:5175'
node scripts/browser/history-pages.mjs
```

The fail-closed fixture runs sequential mobile360×780 and desktop1280×800 contexts with synthetic auth/DTOs, blocks unknown API/external requests and websockets, and never starts servers or reads secrets. It checks ledger loading,20-row pages, older/newer/latest, provenance, empty/error retry; comment order, retained draft/error focus, successful send from history returning newest, deletion-to-empty-history and cached private rows hidden after an active20-second poll receives403. HTTP/console faults are explicitly budgeted. Read the printed `result.json` and screenshots; screenshots are viewport captures, not proof every row was visually reviewed. A deletion mock returning an empty page does not establish Mongo concurrent-delete behavior. Account switching and actual realtime transport are not exercised here; source/VM regressions cover additional fences.

Latest run:12/12 checks, `%TEMP%/lw_history_browser/1795054328949`; no unbudgeted errors/unknown requests, mobile ledger navigation and desktop comments images inspected. The earlier selector failure remains in a separate evidence directory. This is browser integration evidence only—not backend ACL, query cost, throughput, physical iPhone or Safari evidence. Stop only your owned preview afterwards; leave Vite running.

## Friends story/event comment pages (production-build mock only)

Inspect ports4000/4001/5173/5175 and ownership before starting anything. No API or Mongo worker is required. Build the current frontend and use your own loopback production preview5175 as above; do not replace or stop the existing Vite5173. Use the already-installed external Playwright/Chromium tooling:

```powershell
node scripts/browser/friend-comment-pages.mjs --validate
npm --prefix frontend run build
# Start an owned preview as shown above, then in another terminal:
$env:LW_UI_URL = 'http://127.0.0.1:5175'
node scripts/browser/friend-comment-pages.mjs
```

`--validate` checks synthetic IDs/relationships before importing the browser harness. Runtime runs sequential360×780 mobile and1280×800 desktop contexts for both story and event, with Vietnamese locale/timezone and reduced motion. Every API/external request and websocket is intercepted; unknown requests fail closed. The fixture never reads credentials, starts/stops servers or persists real block/comment mutations. Direct synthetic UI document navigation is fulfilled from the same local index, including `?comment=`; this is not deployment deep-link verification.

Six checks per device/resource cover root order/pages, lazy reply history, retained failed draft/error focus, add from history returning newest, delete-to-empty history, deep target focus/highlight and context-seed back navigation, reply success/newest, reply delete, a real20s context poll receiving403 and hiding cached rows, and actual report/block sheets immediately suppressing a cached root and its replies despite a deliberately stale mocked GET. The event consumer supports direct `?comment=` links; existing event inbox DTOs do not supply a comment ID and were not redesigned.

Latest result: **24/24 checks**, `%TEMP%/lw_friend_comments/1795059526539`; JSON reviewed, mobile-story deep-context and desktop-event failed-draft screenshots inspected. No unknown/external requests or unbudgeted errors; injected503/403 HTTP and console errors matched exact budgets. The first preview document404 failure is retained at `%TEMP%/lw_friend_comments/1795059257332`, not counted as PASS. Only the two named screenshots were visually inspected, not all16 captured images.

This proves synthetic UI/wrapper integration, not backend ACL, Mongo cost/concurrency, account switching, real realtime delivery, native push or physical iPhone/Safari behavior. Delete mocks model empty history, not concurrent database writes; block persistence is mocked. Run separately from API/browser regression lifecycles. Stop only the preview you own afterwards and leave Vite running.

## Solo AI chat game (fully intercepted)

Inspect ports4000/4001/5173/5175 and ownership, build frontend, use only an owned production preview5175 as above; leave Vite5173 untouched. No API/Mongo/provider is required:

```powershell
node scripts/browser/scam-game.mjs --validate
npm --prefix frontend run build
$env:LW_UI_URL = 'http://127.0.0.1:5175'
node scripts/browser/scam-game.mjs
```

The fixture blocks unknown API/external requests and websockets; all game/auth responses are synthetic. Its intercepted SSE request is held open (no upstream connection) to avoid artificial EOF/reconnect access transitions during form tests. Terminal composer observation is atomic so removal on loss is not mistaken for an input timeout. Sequential360×780 and1280×800 checks cover Bảng tin → prominent Chơi ngay card → game, Tôi → game, direct/reload entry without auto-start, Friends palette after auth bootstrap, explicit consent/name, provider error draft retention, committed-write/lost-ack GET reconciliation, single-step confirmation plus Enter/Space step selection, retained input across step changes, text selection without switching forms, mobile composer above confirmation and desktop side-by-side layout, terminal-only leaderboard with zero active board requests, wrong form value retention, password reveal/OTP leading zero, three stages600 points, wins/BXH, trust-only meter, continuation at trust0 then AI hang-up retaining100 partial points without a new prop or extra win, read-only loss, reload of pending state, Dừng scam and replay with another character. Keyboard/pointer checks use Chromium automation, not physical touch; native clipboard and mobile keyboard behavior are not verified. `--validate` exits before browser/harness import. Read result JSON and screenshots; automated no-overflow does not prove layout quality. No real provider persona intelligence, Mongo persistence/rank concurrency, native keyboard, Safari/device or production performance claim. Stop only the owned preview afterwards. Local mechanics and provider choices are documented in `backend/docs/scam-game.md`.

Current fixture also asserts immediate outgoing bubbles before a held AI response, empty sent composer/new draft support, inline failed-message recovery, receipt-based deduplication, pending-bubble reconstruction after reload, all three unfinished inputs editable during pending, natural value replies, and shorter password labels. Completion waits for canonical state rather than an empty composer. This does not test actual provider output.

Latest emotion UI result: **16/16 groups**, `%TEMP%/lw_scam_browser/1795099019634`. The fixture additionally checks per-response happy→annoyed→angry→happy transitions, angry without loss, retained emotion during pending/failure, reload persistence, terminal “Cảm xúc cuối” and neutral replay. These are synthetic transitions, not provider keyword handling or proof of character psychology. JSON reviewed: six injected503/422 faults, exactly12 budgeted HTTP/console errors, blocked list empty. Six of28 screenshots inspected: angry/recovered at both sizes, mobile loss and mobile optimistic-pending. Badges fit both viewports; loss/pending captures show result/recovery controls rather than the offscreen badge. Initial run `1795098964901` failed on an assertion racing the replay response; waiting for the new composer before checking neutral resolved the fixture race, then the full rerun passed. Backend32/frontend29 offline suite files and both builds passed. No real API/provider/DB or native-phone verification. Owned5175 preview stopped; existing4000/5173 listeners untouched.

Historical personality/focused-play UI result: **14/14 groups**, `%TEMP%/lw_scam_browser/1795095339409`. JSON reviewed: six injected503/422 faults, exactly12 budgeted HTTP/console errors, blocked list empty. Seven of24 screenshots inspected: chat header, expanded confirmation and terminal leaderboard at both sizes, plus mobile stopped result. Click/keyboard toggles preserve drafts; drag, scroll, text selection and inserted text do not toggle; no panel-local scroll or active leaderboard requests. Backend32/frontend29 offline suite files and both builds passed. Synthetic UI only, not real-model pacing or native touch/clipboard evidence. Owned5175 preview stopped; existing4000/5173 listeners untouched.

Historical optimistic-send/context-contract UI result: **14/14 groups**, `%TEMP%/lw_scam_browser/1795086562399`. JSON reviewed: six injected503/422 faults, exactly12 budgeted HTTP/console errors, blocked list empty. Optimistic-pending, send-error and drawer-error screenshots inspected at both sizes (six of22 inventory captures). Pending user bubble appears before AI completes, newer draft remains independent, failures have nearby recovery controls, and natural account reply appears without a server prop bubble. Lower drawer/composer controls remain scroll-reachable, not all simultaneously visible above fixed navigation. Backend30+frontend29 offline suites/builds passed, with targeted recovery/context checks rerun; no API/provider/Mongo runtime. Owned5175 preview stopped, existing listeners left alone.

Historical trust-only / AI hang-up result: **14/14 checks**, `%TEMP%/lw_scam_browser/1795082365530`. Result JSON reviewed: six injected503/422 faults, exactly12 budgeted HTTP/console errors, no unknown/external requests. One full-width blue trust meter replaces suspicion/warnings; trust0 continuation, AI hang-up after100 confirmed points with best600/wins1 unchanged, no new password and terminal read-only controls are asserted. Character header/trust, loss card and reachable composer/stop screenshots at both viewports were visually inspected (six of18 inventory images, not all captures). Backend30 and frontend29 audited offline suite files plus builds passed; no actual provider/API/Mongo call or win-rate claim. The owned preview was stopped and existing listeners left untouched.

Historical UI-refresh result (before AI hang-up contract): **14/14 checks**, `%TEMP%/lw_scam_browser/1795080777494`; result JSON reviewed, six injected503/422 faults produced exactly12 budgeted HTTP/console errors, no unknown/external requests. The18 viewport captures are an inventory, not18 fully reviewed states. Visual review spans the same-source passing runs: feed/lobby/drawer/BXH/composer on both viewports at `1795080324632`, mobile/desktop character headers plus mobile consent at `1795080617052`, and final desktop consent at `1795080777494`. CTA/composer/stop are asserted scroll-reachable above navigation; textarea width, long wrapping/selectable bubbles and password-toggle draft retention are checked. They are not promised onscreen without scrolling or with a native keyboard open. Earlier failures remain separate (synthetic SSE EOF interrupted actions; a split count/input read raced terminal removal); the fixture now holds SSE and observes terminal input atomically. Latest frontend build and all29 offline suite files passed, including65 lock-store cases and the game VM suite. Backend30-suite evidence predates this frontend-only refresh; no backend runtime/provider probe ran here. Suite-file counts are not individual test counts. The owned preview was stopped; existing Vite was left untouched.

## Friends board, scenarios and comment drafts (2026-11-20)

Fully intercepted production-preview runs at360×780 and1280×800:

- Game: **20/20 groups**, `%TEMP%/lw_scam_browser/1795134793835`. Adds identity two-step and social three-step forms, reload, wrong-answer retention/retry and600-point completion. The extra scenario DTOs/answers are synthetic; backend catalog/scoring is tested separately offline.
- Friends story/event: **28/28 groups**, `%TEMP%/lw_friend_comments/1795134814034`. Adds actual page reload with text restoration and reply reload posting to the original root, alongside history,503 retention,403 hiding and local block checks.
- Couple history: **14/14 groups**, `%TEMP%/lw_history_browser/1795134882712`. Adds actual reload restoration of the couple comment draft.

All three runs passed their exact HTTP/console fault budgets and unknown-request assertions. JSON summaries reviewed. Four screenshots inspected: mobile identity DOB, desktop social second question, mobile Friends story failed draft and desktop couple failed draft. Controls/text fit; lower explanatory text can require scrolling above fixed navigation. This is not a complete visual review of every capture. No real API/provider/DB calls, native-device test or measured production improvement. Only owned preview5175 was stopped; existing4000/5173 listeners were not touched. Held-auth deadline, cross-account browser transitions and every draft revocation race are not covered by these runs; isolated auth/store/coordinator regressions provide narrower synthetic coverage. Parent resource-deletion cleanup was added after these browser runs and is not claimed browser-verified.

## Compact game workspace (2026-11-20)

Latest run: **22/22 groups**, `%TEMP%/lw_scam_browser/1795144891993`, fully intercepted production preview5175. Result JSON:16 injected faults,32 exactly budgeted HTTP/console errors,0 blocked/unknown requests,60 screenshot inventory entries. Bank/identity/social normal-play checks at360×780 and1280×800 assert character/emotion, trust/score, scenario, message viewport, composer and selected confirmation fit above navigation without page scroll. Long history scrolls within the log. One selected form replaces the old accordion; future-step drafts survive switching while only the current stage can submit. “Handle” becomes “Tài khoản”; visible “AI nhập vai” labels are removed.

Additional checks resize to320×780 and360×460 and apply CSS zoom200%, retaining drafts and asserting verification is scroll-reachable above navigation. CSS zoom/viewport resizing is not a native browser zoom or phone-keyboard test. Three final-run images inspected: mobile social second question, desktop bank password, and mobile360×460. An earlier same-layout zoom200% image at `1795144823761` was inspected separately; enlarged text wraps heavily but controls remain scrollable. The60 captures are not60 fully reviewed screens.

Pre-fix runs are retained: `1795144013149` exposed history growing the workspace; `1795144118952` and `1795144178320` exposed document overflow from absolutely positioned hidden speaker labels. Bounded chat sizing and containing speaker labels fixed those defects. `1795144757282` caught a test reading geometry before smooth scrolling completed; explicit instant scrolling fixed the observation, without weakening the reachability assertion.

Audited backend34/frontend30 offline suite files and both builds passed; final frontend build, compact-form VM tests and browser fixture were rerun after the last UI adjustments. No real API/provider/DB, native-device, deployment or production-performance verification. Only owned preview5175 was stopped; existing listeners were left untouched.

## Game money/effects and PIN work reduction (2026-11-20)

Final new-match effect cleanup was rebuilt and rerun: game VM and **22/22 browser groups passed** at `%TEMP%/lw_scam_browser/1795154088418`; blocked list empty and mobile money screenshot inspected. Only the owned5175 preview was stopped afterwards; no existing API/Vite listener was stopped. No commit, push or deployment was performed.

The fully intercepted game run at `%TEMP%/lw_scam_browser/1795152806080` passed **22/22 groups** at360×780 and1280×800, including small-height/320px/enlarged-text regressions. It checks hidden game navigation/back navigation, compact controls/details,600$ base plus90$ synthetic bonus on every scenario win, leaderboard690$, static reduced-motion feedback,10 note/6 smoke particles, typing through the overlay, timed removal and no replay on sync/reload. Result JSON has16 injected503/422 faults,32 budgeted HTTP/console errors and no blocked/unknown requests. Motion screenshots pause CSS animations at600ms/500ms solely for inspection; the normal timer still removes the overlay. Mobile money, desktop loss and mobile final-win screenshots were inspected. These show the intended assets and bonus breakdown, not measured FPS. Earlier run `1795151606860` passed but its default screenshot helper fast-forwarded animations; those captures are not visual evidence of falling notes.

Backend/frontend audited offline commands and builds passed. Synthetic tests cover bonus30/150,2/3-stage wins, final-stage CAS competition/replay, legacy bonus0 and leaderboard cursors750; PIN tests cover cost11/two compares, no request-time dummy hash, no existing-row upsert, missing/duplicate-insert handling, blocked budgets and revision/credential fences. Auth VM tests cover equivalent pending refresh/verify transport reuse, independent waiter abort and stale generation/space/access/revoke/unmount. Actual PIN-browser overlapping `/me` request counts and production CPU were **not** verified; the game browser uses synthetic auth.

Explicit offline benchmark: `node backend/tests/privacy-lock/cpu.cjs` (Node24.18.0/win32, three sequential samples per variant). Baseline cold wall341–351ms/CPU328–360ms versus new cold wall226–240ms/CPU219–234ms. Warm baseline wall229–265ms/CPU219–250ms versus new warm wall281–285ms/CPU280–282ms: **warm samples were slower**, so no warm speedup is claimed. Warm algorithms still perform two bcrypt compares; measured maximum event-loop delay remained roughly202–219ms. This isolates removal of one cold dummy hash, not HTTP/DB latency, server throughput or the user's observed production CPU percentage. No rounds reduction, PIN cache, worker/native dependency or extra installation. No real API/provider/DB, phone/Safari or deployment verification.

## Fifteen-minute game deadline (2026-11-20)

The fixture now supplies server time/deadline and adds idle/pending expiry plus reload at both viewports. It starts synthetic matches with four seconds remaining (does not wait15 real minutes), checks the countdown, retained100$, no bonus/reward effect, terminal read-only UI and reload persistence. Production deadline behavior is tested separately with fake-time service/CAS mocks; no API/Mongo/provider is contacted.

First browser run `1795162569542` failed on an enlarged-text scroll observation reading y=0 before layout settled. The fixture now waits for the same reachability condition while scrolling instantly; it does not relax the geometry assertion. Rerun `1795162655007` passed24 groups, blocked list empty; mobile countdown and desktop pending-timeout screenshots inspected. A subsequent fixture correction resets synthetic scenario/history consistently before expiry. Final rebuilt run `1795163023146` passed24/24 groups after that correction and terminal pending-action cleanup; blocked list empty, mobile timeout result screenshot inspected. Both builds/offline suites passed; clock cleanup and service/repository tests were also rerun after the final test additions. No live API/DB/provider or physical-phone verification.

Offline failures fixed during this change: safe-source harness needed the new time helper allowlisted; prompt context exceeded the old8500-character cap (explicitly raised to8800, observed max8720 across40×3); the no-private-field test matched `gate` inside a public character identifier and now checks JSON field keys instead. Neither a live provider nor a live Mongo deadline predicate was tested.

## Contextual help and distinct game inputs (2026-11-23)

Frontend-only UX/copy change; leaderboard remains the highest terminal-match amount including bonus, not cumulative earnings. Game chat now says “Nhắn cho nhân vật” / “Gửi tin”; the separate mint answer panel says “Đáp án nhận tiền” / “Nộp đáp án”. Detailed rules and reward formulas move into contextual help, while consent, money/privacy warnings and uncertain-result recovery remain at the action.

Final production build and all **32 audited frontend offline suite files** passed, including help lifecycle, game drafts and legacy/current/unknown reward copy. No backend code changed or API regression ran in this change. Fully intercepted browser runs on the owned loopback preview5175:

- Game: **26/26 groups**, `%TEMP%/lw_scam_browser/1795419495770`. Help retains independent chat/answer drafts, makes no game mutation, traps Tab/Shift+Tab and restores focus after Escape. Existing two/three-stage, money/bonus, deadline, pending/retry, reduced-motion, small-height and enlarged-text checks remain. JSON reviewed:16 injected faults,32 exactly budgeted HTTP/console errors, blocked list empty;82 screenshot inventory entries, not82 visually reviewed screens.
- Daily rewards/water: **8/8 groups**, `%TEMP%/lw_pw/shots/daily-rewards-water-1795419602692`. Default formula reduction, accessible quest/moment help, and nested moment-composer help preserve the caption/photo and restore focus. Receipt/uncertain-post recovery and manual-water partner approval still pass. JSON reviewed:1 injected503,2 budgeted HTTP/console errors, blocked list empty;12 screenshot inventory entries.

Images visually inspected include final desktop game workspace, mobile game help, quest help and moment receipt/refetch-held state. Earlier passing same-layout images at `1795419057158` / `daily-rewards-water-1795419126689` supplied mobile game workspace, quest default and moment-help review. This is a selected visual review, not an exhaustive before/after user study. Savings and outing help/copy were source-reviewed and included in the build, but were not browser-verified in these fixtures. The initial stale-consent-selector failure is retained at `%TEMP%/lw_scam_browser/1795418974871`; it is not counted as PASS.

No API/Mongo/provider, real money, physical phone/native keyboard, Safari, deployment or production performance was tested. Browser checks are synthetic UI integration only. Stop only the owned preview after verification; leave any existing Vite listener untouched.

## Install external tooling

PowerShell, from the repository root:

```powershell
New-Item -ItemType Directory -Force "$env:TEMP\lw_pw" | Out-Null
Copy-Item .\scripts\browser\tooling-package.json "$env:TEMP\lw_pw\package.json"
npm install --prefix "$env:TEMP\lw_pw" --ignore-scripts --no-audit --no-fund
$env:CHROME = "$env:LOCALAPPDATA\ms-playwright\chromium-1243\chrome-win64\chrome.exe"
```

The package pins `playwright-core` 1.65.0. It uses the already installed browser; no browser download or frontend installation is required. `LW_PW_HOME` overrides the external tooling directory.

## CP7 browser flow

The operator must first start Vite at localhost:5173 and a fresh local backend at localhost:4000, with local MongoDB `lookwithin_dev`, `NODE_ENV=development`, `STORAGE_PROVIDER=memory`, `AI_PROVIDER=mock`, `AI_CHAT_PROVIDER=mock`, `BANK_PROVIDER=mock`, `PUSH_PROVIDER=mock`, `NODE_APP_INSTANCE=1`, and `SCHEDULER_ENABLED=false`. Set these only in the launched process environment. Registration throttles are reset by the operator restarting the API before a run. Do not point this at a real bank provider or production database.

```powershell
node .\scripts\browser\cp7-savings.mjs
```

Optional process variables: `LW_UI_URL`, `LW_API_URL` (local hosts only), `LW_HEADED=1`, `LW_EVIDENCE_DIR` (default `%TEMP%\lw_pw\shots\cp7-<run-id>`).

The script uses two separate contexts, 360x780, vi-VN, Asia/Ho_Chi_Minh. The partner uses reduced motion. API calls only seed/register/pair accounts and link/clean up the owner's mock bank. Login and all savings mutations run through visible UI.

Coverage: no-bank entry and manual contributions; create proposal/partner consent; pin/Home; both partners' ledger and owner-only deletion; withdrawal reason; target rejection/approval and due date; reached milestone/reduced motion/reload dedup; real Bucket list and Story composers; private bank note; explicit bank-sharing warning; attachment with note privacy; close approval and read-only history. No pause/resume/delete-goal flow exists in the CP7 UI contract.

Screenshots are taken at checkpoints and on failure. `result.json` contains step results and sanitized console, page, HTTP and request failures. No HTTP error is silently accepted. Review screenshots manually after running; the script checks horizontal overflow but cannot establish visual quality. Only synthetic account/transaction data should be used. Screenshots mask email/password inputs, not arbitrary user content. Mock bank data is disconnected/purged in cleanup; test accounts/goals are retained in the local dev DB. If the process is forcibly terminated, cleanup may need to be completed by the operator.

The harness fails fast at the first flow failure and returns exit code 1. Labels follow the current frontend source; if source changes, update selectors rather than bypassing the UI with API assertions. Browser/OS version compatibility and real phone behavior remain operator checks. It is not a restoration of the 13 historical browser suites lost with the temporary directory.

## V12 browser and isolated verification

Run browser flows only after the operator has checked/started owned local mock services. Do not run alongside API smoke lifecycles or performance measurements.

```powershell
node scripts/browser/v12-boat.mjs
node scripts/browser/v12-outings.mjs
$env:LW_BASELINE_FIXTURE = '<private synthetic fixture from v12-baseline>'
node scripts/browser/v12-session.mjs
node scripts/browser/v12-interactions.mjs
node scripts/browser/v12-matrix.mjs
node scripts/browser/v12-populated.mjs
node scripts/browser/v12-savings-list.mjs
```

Outings drives three independent UI logins, invitations, integer/zero-share editing, consent, partial confirmation and restricted history. Its injected 409 checks draft UX, not real CAS concurrency. Session/interactions classify only explicitly injected faults. Matrix is a default-state capture inventory, **not** complete 42-route visual/state acceptance; missing populated fixtures are recorded, not passed. Inspect `result.json` and open screenshots. No credentials, traces, HAR or storage state are evidence artifacts.

Isolated regressions (no browser, API, or process actions):

```powershell
node --test scripts/browser/test-harness.mjs scripts/browser/test-populated.mjs
node frontend/scripts/test-session-mutations.cjs
node frontend/scripts/test-finance-bootstrap.cjs
node --test scripts/browser/test-outing-states.mjs
node scripts/browser/v12-savings-list.mjs --validate
node --import ./backend/node_modules/tsx/dist/loader.mjs backend/scripts/test-savings-list.ts
```

Helper/fixture tests check default full-page versus explicit viewport capture, populated credential masks, sanitized console resource paths, 50-member/100-expense arithmetic, and layout-shift session-window summarization. Component tests load actual TSX with mocked hooks/query/API; they are not browser proof. Savings pipeline mocks do not connect to MongoDB. The helper carries paths only, never resource query strings. `--validate` exits before browser/harness import.

Session harness hardening adds exact original/refresh request counts, `form.requestSubmit()` duplicate exclusion, and expected resource errors scoped by label/path/status/count. Correction to an earlier static review: the old handler **already returned the original bucket401 for all three faults**; reordering did not fix a missing refresh trigger. Extended session runtime has passed 10 cases; HeavyOutings completed 319/319. Latest exact-source evidence and remaining visual limits are recorded in `plan/ENGINEERING_WORKFLOW.md` (evidence and route/state sections), not inferred from these historical counts.

Runtime-verified extensions (see the consolidated engineering workflow for source/evidence attribution): session adds delayed successful read/mutation responses across logout/login in the original document (no reload hiding cache leaks), plus same-tab pending-login duplicate exclusion. CP7 adds an observed successful local entry write whose acknowledgement is replaced with 503, a synthetic busy409 retry, then real same-operationId replay; this is not a process crash/journal guarantee or reload-persistent retry. Expected errors are scoped to declared cases. `v12-populated.mjs` injects GET-only DTOs for 12 long image posts and a 50-member/10-billion-VND ledger at three viewports; it uses local icon imagery and tests rendering only, not actual 50-account API/ACL/cap acceptance. Open the resulting images manually. Do not run any of these while HeavyOutings is alive; verify its OS ownership and actual result first.

Approved isolated test harnesses are distinct from browser `lookwithin_dev`: security owns a disposable loopback mongod and generated credentials, recovery uses a fresh exclusive synthetic DB on local Mongo, and performance reuses the tagged `lookwithin_v12_perf` baseline fixture. They disable dotenv and must never target production. Do not modify database guards to force a run.

```powershell
powershell -NoProfile -File backend/scripts/run-security.ps1 -LogDirectory '<local evidence directory>'
node backend/scripts/run-savings-recovery.mjs --exclusive-synthetic-db
node scripts/performance/run.mjs after-v12-quiet
```

Recovery stops both owned fixture workers before invoking the actual offline CLI. It models a constructed interruption, not a real process crash or distributed worker detector. Performance requires free 4010 and no competing regression/browser workload; report regressions and actual measurement limits. Separate heavy outing profile remains a multi-hour paced test, not included in the ordinary run.

## State-family verification added during closure

Use the same guarded private synthetic baseline and owned mock runtime as above. Run **sequentially**, never alongside smokes or performance. An alternate `LW_API_URL` does not change the frontend's relative `/api` proxy: configure the owned Vite proxy to that same API.

```powershell
node scripts/browser/v12-content-states.mjs
node scripts/browser/v12-friends-states.mjs
node scripts/browser/v12-daily-states.mjs
node scripts/browser/v12-home-states.mjs
node scripts/browser/v12-reflection-states.mjs
node scripts/browser/v12-finance-states.mjs
node scripts/browser/v12-public-states.mjs
node scripts/browser/v12-guards.mjs
node scripts/browser/v12-family-states.mjs
node scripts/browser/v12-accessibility.mjs
```

These state packs use deterministic DTOs, held requests and exact error budgets. Display/failure tests do not prove successful server mutation or ACL. Read `result.json`, open named screenshots, and record full-size versus scaled review. A passing assertion can still capture the wrong scroll position; preserve failed/pre-fix artifacts. Public states need no baseline because authentication requests are intercepted, not sent upstream.

Pure checks:

```powershell
node --test scripts/browser/test-content-states.mjs scripts/browser/test-friends-states.mjs scripts/browser/test-reflection-states.mjs scripts/browser/test-v12-daily-states.mjs scripts/browser/test-finance-states.mjs
node frontend/scripts/test-auth-storage.cjs
node frontend/scripts/test-savings-progress.cjs
node scripts/browser/v12-public-states.mjs --validate
node scripts/browser/v12-guards.mjs --validate
node scripts/performance/outing-http.mjs --check
```

Outing HTTP measurement is separate: `node scripts/performance/outing-http.mjs --exclusive-local-fixture --runtime-lock-held`. It owns port4011 and a random fresh loopback synthetic DB, uses controlled `createApp` startup without `syncIndexes`, retains data, and reports **after-only** HTTP and Mongoose-operation observations. It must not run beside browser/smoke workloads; operation counts are not wire-command counts or a speedup claim.

## Persistent backend smoke matrix

```powershell
.\backend\scripts\run-smokes.ps1
.\backend\scripts\run-smokes.ps1 -Only smoke-market-approval,smoke-savings
.\backend\scripts\run-smokes.ps1 -Only finance -SuiteTimeoutSec 600
```

Unlike the browser harness, this runner explicitly manages backend processes. The operator must release port 4000 (and 4001 for savings) first. It refuses preexisting listeners; the retired legacy helper is not needed, and arbitrary port owners must never be killed. It restarts its own backend for every suite, validates PID creation time before stopping only its own processes, and leaves Vite untouched. Savings uses a second owned API worker on 4001 by default and passes `SAVINGS_SECOND_API_BASE` to the smoke script.

The standard matrix requires all 21 legacy suites plus outings and the isolated security wrapper. Missing selected suites fail, including savings; no silent skip. Savings and outings use two owned workers. Security owns a separate guarded disposable loopback Mongo/API lifecycle, generated synthetic credentials and no-dotenv preload; it does not reuse a production or shared fixture. `-Only` accepts names with/without `smoke-` and `.ps1`, comma-separated or a PowerShell array. Each suite has a bounded timeout (default 300 seconds). The runner forces safe mock/storage/local-DB settings; scheduler alone uses `PUSH_PROVIDER=webpush` with empty VAPID values so its production probe is compatible. Provider settings are injected into child environment blocks without changing `.env` or displaying secret values.

A zero exit code is insufficient: the runner requires PASS assertions, no FAIL lines, an explicit consistent terminal summary, no stderr, and no timeout. It detects the market suite's zero-exit failures. Historical expected counts are informational, since new features may add regression assertions. Sanitized assertion logs and `summary.json` go to `%TEMP%\lw_smokes_<timestamp>` or `-LogDirectory`. Primary raw server logs retain legacy `%TEMP%\lw_server.log` / `.err.log` paths needed by existing smoke privacy assertions; second-worker logs use `_4001`. Raw logs and child errors are not copied to evidence or printed. Inspect local raw logs privately when startup fails.

Avoid running date-sensitive suites across midnight Asia/Ho_Chi_Minh. The runner modifies local dev data and may run scheduler jobs against previously seeded local records. Do not run concurrently with another smoke/browser session.
