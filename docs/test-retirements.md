# Test retirements

Ledger for `scripts/test-inventory-gate.sh`: every test title that shipped in a
release and later disappeared must be listed here with the reason. The gate
blocks any release whose inventory diff contains a title absent from this file.
A test file whose `expect(` count went down must be listed here by its
backticked path with the reason (the `###` file headings count). Entries must
be backticked: the gate matches `` `title` `` / `` `path` ``, not bare text.

## v2.5.15 -> v2.5.16

- `writes defaults when settings file does not exist`: semantics deliberately replaced - the first run no longer copies the defaults into settings.json, because that froze the layout. Replaced by "returns defaults in memory when settings file does not exist, without writing anything" (same default-value assertions, plus no file or directory created).

## v2.5.11 -> upstream merge (32 commits)

- `gives ASCII control characters no width`: upstream a58e148 (#781) prints a tab as one space instead of a tab-stop width, so a tab now measures 1; replaced by "counts a tab as one column, the space it is printed as" (tab) and "gives other ASCII control characters no width" (DEL).
- `leaves plain text, Unicode and tabs and newlines alone`: same a58e148 (#781) change - a tab is printed as one space, so it is no longer passed through unchanged; replaced by "leaves plain text, Unicode and newlines alone" and "prints a tab as one space".
- `setRefreshInterval should do nothing when no statusLine exists`: upstream 11f6e74 (#805) makes setRefreshInterval report failures instead of silently returning; replaced by "setRefreshInterval should reject without writing when no statusLine exists".
- `setRefreshInterval should leave unreadable settings untouched`: same 11f6e74 (#805) change - setRefreshInterval rejects on unreadable settings and still leaves the file untouched; replaced by "setRefreshInterval should reject and leave unreadable settings untouched".
- `uninstallStatusLine should warn and return without modifying invalid settings`: same 11f6e74 (#805) change - uninstallStatusLine aborts with an error instead of warning and returning; replaced by "uninstallStatusLine should abort without touching settings that cannot be parsed".
- `should cycle file, VS Code, Cursor, then off without changing display metadata`: upstream 3dc54cd (#800) adds Zed to the IDE link cycle; replaced by "should cycle file, VS Code, Cursor, Zed, then off without changing display metadata".
- `should migrate legacy cursor metadata when cycling IDE link modes`: same 3dc54cd (#800) change - the mode after legacy cursor is now Zed, not off; replaced by "should migrate legacy cursor metadata to the next IDE link mode" (asserts `linkToIDE` is `zed`).

## v2.5.10 -> upstream merge

- `renders disconnected glyph (U+F6AC) when OFF`: upstream #605 changes the disconnected glyph to nf-md-wifi_off (U+F05AA); replaced by "renders nf-md-wifi_off (U+F05AA) when OFF".
- `is the snapshot path only in a child the supervisor started`: dev-reload hardening no longer honors a state path from the environment alone; the snapshot path is derived only for a child the supervisor started. Replaced by "derives a fixed snapshot path only in a child the supervisor started".

## v2.5.8 -> upstream merge (28 commits)

- `keeps manual separators when removal is not requested`: upstream 21f010e (#713) drops the "remove manual separators" option, so toggling Powerline never deletes a manual separator; replaced by "does not delete a manual separator across an enable then disable round trip".
- `removes manual separators while preserving flex separators when requested`: same 21f010e (#713) removal of the option; replaced by "keeps manual separators alongside flex separators when enabling".
- `uses the credentials file on non-macOS`: upstream 7cabd22 (#760) turns it into a parameterised test; replaced by "uses the credentials file on %s" (linux, win32).
- `runs a confirmed install once, ignoring Enter and ESC until it finishes`: upstream 9e4acc8 (#700, dev reload) also ignores Ctrl+R during the install; replaced by "runs a confirmed install once, ignoring Enter, ESC and Ctrl+R until it finishes".
- `runs the pinned version update once, ignoring Enter and ESC until it finishes`: same 9e4acc8 (#700) change; replaced by "runs the pinned version update once, ignoring Enter, ESC and Ctrl+R until it finishes".
- `merges across a widget that rendered empty`: semantics deliberately narrowed upstream in 8e63775 (#698, end a merge at a hidden widget that isn't merged onward); replaced by "merges across an empty widget that is merged too" and "ends a merge at an empty widget that is not merged".
- `lets a merge:no-padding widget glue to the next visible widget across an empty middle widget`: same 8e63775 (#698) change - a merge no longer crosses an empty widget that is not merged onward; replaced by "carries a merge across an empty widget that is merged too, without the default separator".
- `lets a merge:true widget own the boundary across an empty middle widget`: same 8e63775 (#698) change; replaced by "carries a merge across an empty widget that is merged too, without the default separator".
- `honors merge state on the previous rendered widget across hidden widgets`: same 8e63775 (#698) change; replaced by "honors merge state on the previous rendered widget across hidden widgets that are merged too" and "ends a merge at a hidden widget that is not merged onward".
- `declares the no-data hideable state`: upstream bd6fcb1 (#697) adds the under-limit hideable state; replaced by "declares the no-data and under-limit hideable states".
- `should render no git when branch and commit lookups are empty`: upstream 35ddf52 (#705) adds a jj lookup; replaced by "should render no git when branch, jj and commit lookups are empty".
- `should render the short commit on a detached HEAD`: upstream 35ddf52 (#705) moves it into a jj describe block; replaced by "should render the short commit on a detached HEAD in a git repo nested in it".
- `src/utils/__tests__/renderer-separator-collapse.test.ts`: expect() count 33 -> 29 because upstream 8e63775 (#698) folded the two merge-across-empty tests into one.

## v2.5.6 -> upstream merge (9 commits)

- `drops an 8-bit CSI sequence\`: upstream c08a59d (#704) keeps 8-bit color codes in their 7-bit form instead of dropping the CSI introducer; replaced by "keeps 8-bit color codes, written in their 7-bit form" and "keeps an 8-bit hyperlink with a safe URL, written in its 7-bit form".
- `strips OSC links and clamps preview lines to the terminal width`: upstream bed8501 (#701) preserves OSC links in the preview; replaced by "preserves OSC links and clamps preview lines to the terminal width", "closes a truncated link before the ellipsis" and "still removes non-link OSC sequences".

## v2.5.2 -> v2.5.3

- `averages the two middle rates for an even count`: median rate replaced by the minimax crossing fit (fitRate) in 761bb45; replaced by "jittered data: the long span bounds the rate, and tau is positive".
- `is the median of the last five rates`: median rate replaced by the minimax crossing fit (fitRate) in 761bb45; replaced by "jittered data: the long span bounds the rate, and tau is positive".
- `rebases when the last three rates all deviate more than 25% the same way`: change-point rebase replaced by fitting only the last 40 crossings (FIT_WINDOW) in 761bb45; replaced by "caps the history at 200 crossings and fits the last 40".
- `does not rebase when only two of the last three deviate`: change-point rebase replaced by fitting only the last 40 crossings (FIT_WINDOW) in 761bb45; replaced by "caps the history at 200 crossings and fits the last 40".
- `does not rebase when the deviations go in mixed directions`: change-point rebase replaced by fitting only the last 40 crossings (FIT_WINDOW) in 761bb45; replaced by "caps the history at 200 crossings and fits the last 40".
- `does not resurrect dropped observations when the full list is merged again`: mergeObservations replaced by mergeCrossings in 761bb45; replaced by "keeps stored crossings that the incoming set no longer covers (pruned samples)".
- `dedupes by at with the existing observation winning, and sorts`: mergeObservations replaced by mergeCrossings in 761bb45; replaced by "an incoming crossing replaces a stored one with the same week and level".
- `keeps only the last 50 observations`: change-point rebase replaced by fitting only the last 40 crossings (FIT_WINDOW) in 761bb45; replaced by "caps the history at 200 crossings and fits the last 40".
- `is null for a missing store or fewer than two observations`: step-pair observations replaced by step crossings in 761bb45; replaced by "returns null for a missing file" (store) and "returns null with fewer than two crossings" (fit).
- `emits a rate for a clean two-step interval`: step-pair observations replaced by step crossings in 761bb45; replaced by "exact data gives rate 0.05 with tau near zero".
- `emits nothing when a lossy reset sits inside the interval`: step-pair observations replaced by step crossings in 761bb45; replaced by "a lossy reset starts a new stretch whose cumulative restarts at zero".
- `emits nothing when the session span is below the minimum`: MIN_SESSION_SPAN replaced by the crossing-span check in 761bb45; replaced by "returns null when the session span is too small to trust the rate".
- `includes an interval whose reset is not lossy and accumulates span across it`: step-pair observations replaced by step crossings in 761bb45; replaced by "keeps accumulating across a five-hour reset".
- `interpolates between integer weekly steps using session progress`: step-pair interpolation replaced by crossing midpoints in 761bb45; replaced by "uses the crossing midpoints with a stored rate".
- `returns null with one step, no stored rate and no observation`: step-pair observations replaced by step crossings in 761bb45; replaced by "returns null with one crossing and no stored rate".
- `returns observations from two weekly windows, ordered by at`: step-pair observations replaced by step crossings in 761bb45; replaced by "returns crossings from two weekly windows, ordered by at".
- `uses a stored rate when the live window has only one step`: step-pair observations replaced by step crossings in 761bb45; replaced by "uses a stored rate when the live window has only one crossing".
- `src/utils/__tests__/weekly-calibration.test.ts`: expect() count 29 -> 21 because the median/change-point assertions went with the code they tested in 761bb45.

## v2.5.2 -> upstream merge (69 commits)

- `clearAllWidgetStyling strips styling fields from every widget`: semantics deliberately changed upstream in dfa54ba (#682, keep the number format when resetting colors) - clearAllWidgetStyling now keeps `numberFormat`. Replaced by "clearAllWidgetStyling strips styling fields from every widget, keeping number formats" (asserts `numberFormat` survives on tokens-output).
- `wraps to last position when moving widget up from first position`: reworded upstream in 5c92391 (#689, move wrap); same wrap assertion. Replaced by "wraps to last position when moving widget up from first position, keeping the others in order" (fixture and expected order of the other widgets changed).
- `wraps to first position when moving widget down from last position`: reworded upstream in 5c92391 (#689, move wrap); same wrap assertion. Replaced by "wraps to first position when moving widget down from last position, keeping the others in order" (fixture and expected order of the other widgets changed).
- `should render no git when branch lookup is empty`: reworded upstream in fa9bb7e (#679, detached HEAD); the lookup now also mocks an empty commit lookup. Replaced by "should render no git when branch and commit lookups are empty".
- `toggles the emoji countdown on and off with the e keybind`: fork deviation - the fork moves the emoji toggle from `e` to `o` because upstream reserves `e` for edit-label. Replaced by "toggles the emoji countdown on and off with the o keybind" (asserts the custom keybind is `o`).
- `installStatusLine should warn and recover when existing settings are invalid`: semantics deliberately replaced upstream in 475e401 (#627, keep unreadable Claude settings instead of overwriting them) - install now aborts without touching the file and writes no `.bak` or `.orig`. Replaced by "installStatusLine should abort without touching existing settings that cannot be parsed".
- `falls back to tput cols when ancestor probing fails`: semantics deliberately removed upstream in 12fdad4 (#683, drop tput's made-up width) - there is no tput fallback any more. Replaced by "returns null rather than a terminfo default when no ancestor has a terminal" (asserts tput is never called).
- `returns null when ancestor and fallback probes fail`: same 12fdad4 (#683) removal of the tput fallback. Replaced by "returns null when ancestor probes fail" (same ps and stty stubs, without the tput stub).
- `src/utils/__tests__/terminal.test.ts`: expect() count 46 -> 45. The two tput-fallback tests held 4 expects (3 + 1); their replacements hold 3 (2 in the terminfo-default test, 1 in the ancestor-probes-fail test). Net -1, caused by the 12fdad4 (#683) removal above.

## v2.5.0 -> v2.5.1

- `extracts session and weekly usage from rate_limits`: semantics deliberately replaced in a56a58e - weekly usage now comes from the API, not the status-line payload (the payload's seven_day value was stale). Replaced by "extracts session usage and weekly reset from rate_limits, not weekly usage" (asserts `weeklyUsage` undefined, reset kept).
- `uses rate_limits from StatusJSON instead of fetching from API`: same a56a58e change; replaced by "uses session rate_limits from StatusJSON without fetching from API" (asserts session 42, `weeklyUsage` undefined, no fetch).

## v2.4.18 -> upstream merge (14 commits)

- `uses h to toggle reset timer hour format in timestamp mode`: upstream #542 moved the hour-format toggle to `f` (`h` now hides placeholders); same assertion as "uses f to toggle reset timer hour format in timestamp mode".
- `absent when fable placeholder (percent 0, no resets_at)`: semantics deliberately replaced by upstream #534 - a model-scoped 0% entry with no resets_at is real zero usage. Replaced by "treats a model-scoped weekly limit at 0% with no resets_at as real zero usage, not a placeholder".
- `treats a placeholder fable window as conclusive when core usage fields are present`: same #534 change; replaced by "parses an unused fable quota (0%, no resets_at) as real zero usage and serves it from cache" (asserts `weeklyFableUsage: 0`, cached).
- `widgets declaring hideable states leave the shared hide key free`: renamed upstream to "widgets declaring hideable states leave the shared hide key free in every mode", which also covers every display mode.
- `src/utils/__tests__/usage-fetch.test.ts`: upstream carries "treats a missing fable window as conclusive when core usage fields are present" twice; the second copy used upstream's `fableUsage` field, absent in the fork, so the duplicate was dropped (the first copy keeps the assertions on `weeklyFableUsage`).

## v2.4.14 -> upstream merge, found by the widened gate

The first version of the gate only saw single-quoted `it('...')` titles and
matched ledger text by substring, so it missed `it.each(...)('$name ...')`
template titles and assertions deleted from tests that kept their title. These
come from the same #430 unified-hideable-state change as the section below. Each
one was checked against its replacement at HEAD.

### `src/widgets/__tests__/GitConflicts.test.ts` (no-git)

- `hides no git when configured`: same assertion (`render({ hideNoGit: true })` is `null`), now titled "hides no git through the shared hide state".

### `src/widgets/__tests__/GitWidgetSharedBehavior.test.ts`

- `$name should expose hide-no-git keybind`: per-widget hide keybinds were removed on purpose. "$name should not declare per-widget hide keybinds" now asserts they are gone.
- `$name should toggle hideNoGit metadata`: replaced by "$name should enable no-git via the unified hide metadata".
- `$name should show hide-no-git modifier in editor display`: the per-widget modifier text is gone. The shared hide modifier is covered in `src/widgets/shared/__tests__/hideable.test.ts` ("formats the hide modifier text from enabled state keys"). Also the reason for the expect() drop 4 -> 3.

### `src/widgets/__tests__/JjWidgetSharedBehavior.test.ts`

- `$name should expose hide-no-jj keybind`: same as the git case. "$name should not declare per-widget hide keybinds" covers it.
- `$name should toggle hideNoJj metadata`: replaced by "$name should enable no-jj via the unified hide metadata".
- `$name should show hide-no-jj modifier in editor display`: covered by the shared hideable modifier test. Also the reason for the expect() drop 4 -> 3.

### `src/widgets/__tests__/ExtraUsageUtilization.test.ts`

The `exposes and toggles hide-if-disabled configuration` test (its title is listed under ExtraUsageRemaining below) was replaced by "declares the disabled and no-data hideable states alongside display keybinds" and "hides usage errors when the no-data state is enabled". The expect() count drops 23 -> 21 because the legacy `toggle-hide-disabled` action assertions were removed with the action.

## v2.4.14 -> upstream merge (16 commits, unified hideable states #430)

Upstream PR #430 replaced per-widget ad-hoc hide flags (`hideNoGit`, `hideTitle`, `hideStatus`, hide-zero, hide-when-empty, hide-if-disabled) with a single hideable-state system driven by an `h` checklist and `metadata.hide`. The old titles tested the legacy flags/keybinds; equivalent or broader coverage exists under new titles in the same files (e.g. "hides zero conflicts through the shared hide state", "should render preview without status when the status state is hidden", "hides a zero metric value when the zero hideable state is enabled"). Verified per file against the surviving suite.

### `src/widgets/__tests__/CacheTimer.test.ts`

- `annotates the editor only when hide-when-empty is enabled`
- `exposes a hide-when-empty keybind and toggles the flag`

### `src/widgets/__tests__/ExtraUsageRemaining.test.ts`

- `exposes and toggles hide-if-disabled configuration`

### `src/widgets/__tests__/CompactionCounter.test.ts`

- `hides a zero metric value when hide zero is enabled`
- `shows hide zero in the editor display when enabled`
- `toggles hide zero metadata on and off`
- `uses only metric and hide-zero keybinds in metric mode`

### `src/widgets/__tests__/GitConflicts.test.ts`

- `renders preview content`
- `renders the conflict count`
- `renders zero conflicts instead of hiding the widget`

### `src/widgets/__tests__/GitCiStatus.test.ts`

- `returns null when hideNoGit and not in a git repo`

### `src/widgets/__tests__/GitPr.test.ts`

- `should render preview without status when hideStatus enabled`
- `should render preview without title when hideTitle enabled`
- `should return null when hideNoGit and not in git repo`

### `src/widgets/__tests__/Skills.test.ts`

- `shows hide-when-empty in editor modifier text when enabled`
- `toggles hide-when-empty metadata`

### `src/widgets/__tests__/CacheWidgets.test.ts`

- `toggles cache options via custom keybind actions`

### `src/tui/components/color-menu/__tests__/mutations.test.ts`

Same test, extended: upstream added `numberFormat` to the stripped fields and updated the title to match (`resetWidgetStyling removes color, backgroundColor, bold, dim, and numberFormat from one widget`).

- `resetWidgetStyling removes color, backgroundColor, bold, and dim from one widget`

## v2.4.10 -> v2.4.11 (upstream merge, 71 commits)

### `src/tui/components/color-menu/__tests__/mutations.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `resetWidgetStyling removes color, backgroundColor, and bold from one widget`

### `src/utils/__tests__/compaction.test.ts`

The fork's percentage-drop compaction detector (session-state cache, drop thresholds, session-id hashing) was replaced wholesale in the v2.4.11 upstream merge by upstream's transcript-based `getCompactionStats` (parses `compact_boundary` markers). The implementation these tests exercised no longer exists; upstream's own compaction.test.ts covers the replacement.

- `accepts custom threshold`
- `accepts custom threshold in options`
- `detects 3-point drop on 1M window`
- `detects compaction when ctx drops by more than 2 points`
- `detects compaction when the context window size is unchanged`
- `detects drops using non-integer percentages`
- `detects large compaction on 200K window`
- `detects multiple sequential compactions`
- `does not detect on first render (sentinel prevCtxPct)`
- `does not detect when ctx drops by 1 point (rounding noise)`
- `does not detect when ctx drops by exactly 2 points`
- `does not detect when ctx increases`
- `does not detect when ctx stays the same`
- `does not throw on write failure`
- `handles a session that starts at 0% (sentinel guards first render)`
- `hashes empty session ID to avoid blank filename leaf`
- `hashes session IDs that contain only illegal characters to avoid collision`
- `increments existing count`
- `learns the context window size for legacy state without incrementing`
- `resets the baseline without incrementing when the context window size changes`
- `returns fresh state for unknown session`
- `returns fresh state when cache file exceeds size cap`
- `returns fresh state when cache file has corrupted JSON`
- `returns state unchanged for Infinity input`
- `returns state unchanged for NaN input (no poison)`
- `returns state unchanged for negative input`
- `round-trips state through save and load`
- `sanitizes path traversal in session ID`
- `stores the current context window size when provided`
- `updates prevCtxPct regardless of detection`
- `uses zod defaults for missing fields in cache file`
- `with threshold 0, every strict drop counts`

### `src/utils/__tests__/config.test.ts`

Upstream changed invalid-settings semantics in 2.2.x: an unreadable settings.json is now preserved untouched (defaults render in memory) instead of backed up and overwritten. The new tests assert the file is NOT rewritten - the safer behavior superseded these.

- `backs up invalid JSON and recovers with defaults`
- `backs up invalid v1 payloads and recovers with defaults`

### `src/utils/__tests__/powerline-settings.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `removes manual separators when requested`

### `src/utils/__tests__/usage-prefetch.test.ts`

Upstream semantics adopted in the v2.4.11 merge: null per-model stdin buckets no longer parse as authoritative 0% - the scoped API usage is refetched instead. Replaced by upstream's "does not let null per-model stdin buckets overwrite scoped API usage" tests.

- `treats null per-model buckets as zero usage`
- `treats null requested per-model buckets as zero usage without fetching`

### `src/utils/__tests__/widgets.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `hides both separator types in powerline mode`

### `src/widgets/__tests__/BlockResetTimer.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `returns null when neither timer data nor usage error exists`

### `src/widgets/__tests__/CompactionCounter.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `uses f and n as keybinds for the default format`

### `src/widgets/__tests__/RemoteControlStatus.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `returns "off" when OFF`
- `returns "on" in preview mode`
- `returns "on" when ON`

### `src/widgets/__tests__/TokensWidgets.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `fall back to token metrics when context_window data is missing`
- `use context_window values for input/output and tokenMetrics totals for cached/total`

### `src/widgets/__tests__/WeeklyResetTimer.test.ts`

Renamed/reworded in the v2.4.11 upstream merge; equivalent assertions exist in the same file under upstream's new titles (verified per file via keyword match on the surviving suite).

- `returns null when neither weekly reset data nor usage error exists`
