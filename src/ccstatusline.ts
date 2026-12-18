#!/usr/bin/env node
import chalk from 'chalk';

import type { SkillsMetrics } from './types';
import type { RenderContext } from './types/RenderContext';
import type { StatusJSON } from './types/StatusJSON';
import { StatusJSONSchema } from './types/StatusJSON';
import {
    getVisibleText,
    replaceSpacesForOutput
} from './utils/ansi';
import { isApiBilling } from './utils/billing';
import { resolveApiBilling } from './utils/billing-cycle';
import { prefetchClaudeStatusIfNeeded } from './utils/claude-service-status';
import { updateColorMap } from './utils/colors';
import { renderCompactOutput } from './utils/compact-renderer';
import { ZERO_COMPACTION_STATS } from './utils/compaction';
import {
    getConfigLoadError,
    initConfigPath,
    loadSettings,
    saveSettings
} from './utils/config';
import {
    GIT_REVIEW_REFRESH_FLAG,
    refreshGitReviewCacheFromCli
} from './utils/git-review-cache';
import { handleHookInput } from './utils/hook-handler';
import { getTranscriptAnalysis } from './utils/jsonl';
import { prefetchLlamaSwapData } from './utils/llama-swap-prefetch';
import { advanceGlobalPowerlineThemeIndex } from './utils/powerline-theme-index';
import { saveRateLimitSnapshot } from './utils/rate-limit-snapshot';
import {
    buildConfigWarningBadge,
    calculateMaxWidthsFromPreRendered,
    countPowerlineStartCapSlots,
    preRenderAllWidgets,
    renderStatusLine,
    resolveEffectiveTerminalWidth
} from './utils/renderer';
import { advanceGlobalSeparatorIndex } from './utils/separator-index';
import { resolveLightMode } from './utils/session-count';
import { computeSessionForecastIfNeeded } from './utils/session-forecast-prefetch';
import { getDefaultSessionUsageHistoryDeps } from './utils/session-usage-history';
import { getSkillsMetrics } from './utils/skills';
import {
    getWidgetSpeedWindowSeconds,
    isWidgetSpeedWindowEnabled
} from './utils/speed-window';
import {
    getPackageVersion,
    getTerminalWidth
} from './utils/terminal';
import { sanitizeTerminalText } from './utils/terminal-sanitize';
import { fetchAccountEmail } from './utils/usage';
import { prefetchUsageDataIfNeeded } from './utils/usage-prefetch';
import { ensureWindowsUtf8CodePage } from './utils/windows-code-page';

const COMPACT_THRESHOLD = 100;
const TEAM_LEAD_DEFAULT_WIDTH = 60;

function shouldUseCompactMode(width: number | null, data: StatusJSON): boolean {
    if (width !== null && width > 0 && width < COMPACT_THRESHOLD)
        return true;
    if (data.agent?.name === 'team-lead')
        return true;
    return false;
}

// Captured before --config is parsed out of process.argv, so the dev reload
// supervisor can relaunch with exactly the arguments it was started with
const LAUNCH_ARGS = process.argv.slice(2);

function hasSessionDurationInStatusJson(data: StatusJSON): boolean {
    const durationMs = data.cost?.total_duration_ms;
    return typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0;
}

const DISPATCHABLE_HOOK_EVENT_NAMES = new Set(['PreToolUse', 'UserPromptSubmit']);

// syncWidgetHooks() builds the configured hook command as `${statusCommand} --hook`.
// When statusCommand is itself a wrapped command (e.g. `bash -c '... ccstatusline'`),
// that concatenation puts --hook outside the wrapper's quotes, so when Claude Code
// executes the already-malformed configured command, the flag never reaches this
// process's argv and the hook payload arrives on the piped-input path instead.
// StatusJSONSchema is a looseObject that accepts this shape too, so without this
// check the hook JSON would render as (garbled) status output.
function isDispatchableHookPayload(data: unknown): boolean {
    if (typeof data !== 'object' || data === null) {
        return false;
    }
    const { hook_event_name: hookEventName, session_id: sessionId } = data as Record<string, unknown>;
    return typeof hookEventName === 'string'
        && DISPATCHABLE_HOOK_EVENT_NAMES.has(hookEventName)
        && typeof sessionId === 'string'
        && sessionId.length > 0;
}

async function readStdin(): Promise<string | null> {
    // Check if stdin is a TTY (terminal) - if it is, there's no piped data
    if (process.stdin.isTTY) {
        return null;
    }

    const chunks: string[] = [];

    try {
        // Use Node.js compatible approach
        if (typeof Bun !== 'undefined') {
            // Bun environment
            const decoder = new TextDecoder();
            for await (const chunk of Bun.stdin.stream()) {
                chunks.push(decoder.decode(chunk));
            }
        } else {
            // Node.js environment
            process.stdin.setEncoding('utf8');
            for await (const chunk of process.stdin) {
                chunks.push(chunk as string);
            }
        }
        return chunks.join('');
    } catch {
        return null;
    }
}

async function renderMultipleLines(data: StatusJSON, rawData: Record<string, unknown>) {
    saveRateLimitSnapshot(data.rate_limits);

    const settings = await loadSettings();
    const configError = getConfigLoadError();

    // Set global chalk level based on settings
    chalk.level = settings.colorLevel;

    // Update color map after setting chalk level
    updateColorMap();

    // Get all lines to render
    const lines = settings.lines;

    // Check if session clock is needed
    const hasSessionClock = lines.some(line => line.some(item => item.type === 'session-clock'));

    const speedWidgetTypes = new Set(['output-speed', 'input-speed', 'total-speed']);
    const hasSpeedItems = lines.some(line => line.some(item => speedWidgetTypes.has(item.type)));
    const hasCompactionWidget = lines.some(line => line.some(item => item.type === 'compaction-counter'));
    const hasThinkingEffortWidget = lines.some(line => line.some(item => item.type === 'thinking-effort'));
    const hasSessionNameWidget = lines.some(line => line.some(item => item.type === 'session-name'));
    const hasAccountEmailWidget = lines.some(line => line.some(item => item.type === 'claude-account-email'));
    const needsTranscriptThinkingEffort = hasThinkingEffortWidget
        && (!data.effort || !('level' in data.effort));
    const requestedSpeedWindows = new Set<number>();
    for (const line of lines) {
        for (const item of line) {
            if (speedWidgetTypes.has(item.type) && isWidgetSpeedWindowEnabled(item)) {
                requestedSpeedWindows.add(getWidgetSpeedWindowSeconds(item));
            }
        }
    }

    const transcriptAnalysisPromise = data.transcript_path
        ? getTranscriptAnalysis(data.transcript_path, {
            includeSessionDuration: hasSessionClock && !hasSessionDurationInStatusJson(data),
            includeSpeedMetrics: hasSpeedItems,
            includeSubagents: true,
            speedWindowSeconds: Array.from(requestedSpeedWindows),
            includeCompactionStats: hasCompactionWidget,
            includeThinkingEffort: needsTranscriptThinkingEffort,
            includeSessionName: hasSessionNameWidget
        })
        : Promise.resolve(null);
    // Once per render, not per widget
    const apiBilling = isApiBilling() ? resolveApiBilling(settings, data.session_id, data.cost?.total_cost_usd) : null;
    const [transcriptAnalysis, usageData, claudeStatusData, llamaSwapData, accountEmail] = await Promise.all([
        transcriptAnalysisPromise,
        prefetchUsageDataIfNeeded(lines, data),
        prefetchClaudeStatusIfNeeded(lines),
        prefetchLlamaSwapData(lines, data),
        hasAccountEmailWidget ? fetchAccountEmail() : Promise.resolve(undefined)
    ]);
    const sessionForecast = computeSessionForecastIfNeeded(lines, usageData, getDefaultSessionUsageHistoryDeps(data, usageData));

    const tokenMetrics = transcriptAnalysis?.tokenMetrics ?? null;
    const sessionDuration = transcriptAnalysis?.sessionDuration ?? null;
    const speedMetrics = transcriptAnalysis?.speedMetricsCollection?.sessionAverage ?? null;
    const windowedSpeedMetrics = transcriptAnalysis?.speedMetricsCollection?.windowed ?? null;

    let skillsMetrics: SkillsMetrics | null = null;
    if (data.session_id) {
        skillsMetrics = getSkillsMetrics(data.session_id);
    }

    // Detect terminal width once for compact mode detection
    const terminalWidth = getTerminalWidth();

    // Determine compact mode BEFORE widget rendering so widgets can adapt
    const compact = shouldUseCompactMode(terminalWidth, data);
    const compactWidth = compact
        ? (terminalWidth !== null && terminalWidth > 0
            ? terminalWidth - 6
            : TEAM_LEAD_DEFAULT_WIDTH)
        : null;

    // Create render context — use compactWidth as terminalWidth so widgets render shorter
    const effectiveWidth = compactWidth ?? terminalWidth;

    const compactionData = hasCompactionWidget
        ? (transcriptAnalysis?.compactionData ?? ZERO_COMPACTION_STATS)
        : null;

    // Adaptive light mode: when many sessions render concurrently, stretch
    // the expensive cache TTLs (git execSync, custom commands) so refreshes
    // happen less often. Widget output is unchanged; only staleness windows
    // grow. Adjusted values go into locals: mutating `settings` here would
    // leak the inflated TTLs into the saveSettings call in the updatemessage
    // flow below, ratcheting them up on every render.
    const { lightMode, ttlMultiplier } = resolveLightMode(settings, data.session_id);
    const gitCacheTtlSeconds = lightMode
        ? settings.gitCacheTtlSeconds * ttlMultiplier
        : settings.gitCacheTtlSeconds;
    const customCommandCacheTtlSeconds = lightMode
        ? settings.customCommandCacheTtlSeconds * ttlMultiplier
        : settings.customCommandCacheTtlSeconds;

    // Create render context
    const context: RenderContext = {
        data,
        rawData,
        tokenMetrics,
        speedMetrics,
        windowedSpeedMetrics,
        usageData,
        sessionForecast,
        claudeStatusData,
        accountEmail,
        sessionDuration,
        transcriptSessionName: hasSessionNameWidget
            ? (transcriptAnalysis?.sessionName ?? null)
            : undefined,
        transcriptThinkingEffort: needsTranscriptThinkingEffort
            ? (transcriptAnalysis?.thinkingEffort ?? null)
            : undefined,
        skillsMetrics,
        compactionData,
        terminalWidth: effectiveWidth,
        isPreview: false,
        minimalist: settings.minimalistMode,
        gitCacheTtlSeconds,
        customCommandCacheTtlSeconds,
        gitReviewNeedsChecks: lines.some(line => line.some(item => item.type === 'git-ci-status')),
        llamaSwapData,
        apiBilling
    };

    // Always pre-render all widgets once (for efficiency)
    const preRenderedLines = preRenderAllWidgets(lines, settings, context);

    let configBadgePrepended = false;
    if (compact && compactWidth) {
        renderCompactOutput(preRenderedLines, settings, compactWidth);
    } else {
        // Render each line using pre-rendered content. Lines are buffered: if any
        // line overflows the available width, the whole block re-flows at widget
        // boundaries (like compact mode) instead of being cut off with "...".
        const preCalculatedMaxWidths = calculateMaxWidthsFromPreRendered(preRenderedLines, settings);
        const pendingLines: string[] = [];
        const overflow = { hit: false };
        context.onLineOverflow = () => { overflow.hit = true; };
        let globalSeparatorIndex = 0;
        let globalPowerlineThemeIndex = 0;
        let globalPowerlineStartCapIndex = 0;
        for (let i = 0; i < lines.length; i++) {
            const lineItems = lines[i];
            if (lineItems && lineItems.length > 0) {
                const preRenderedWidgets = preRenderedLines[i] ?? [];
                const lineContext = {
                    ...context,
                    lineIndex: i,
                    globalSeparatorIndex,
                    globalPowerlineThemeIndex,
                    globalPowerlineStartCapIndex
                };
                let line = renderStatusLine(lineItems, settings, lineContext, preRenderedWidgets, preCalculatedMaxWidths);

                // Only output the line if it has content (not just ANSI codes)
                // Strip ANSI codes to check if there's actual text
                const strippedLine = getVisibleText(line).trim();
                if (strippedLine.length > 0) {
                    if (configError && !configBadgePrepended) {
                        // On the error path settings are always inMemoryDefaults(), whose separators render as ' | '.
                        line = `${buildConfigWarningBadge(settings.colorLevel)} | ${line}`;
                        configBadgePrepended = true;
                    }

                    // Replace spaces with characters VS Code won't trim (see replaceSpacesForOutput)
                    // The renderer's own output is colors and links; this is the last
                    // stop before the terminal for anything else (separators, settings)
                    let outputLine = replaceSpacesForOutput(sanitizeTerminalText(line));

                    // Add reset code at the beginning to override Claude Code's dim setting
                    outputLine = '\x1b[0m' + outputLine;
                    pendingLines.push(outputLine);

                    globalSeparatorIndex = advanceGlobalSeparatorIndex(globalSeparatorIndex, lineItems, preRenderedWidgets);
                    if (settings.powerline.enabled) {
                        globalPowerlineStartCapIndex += countPowerlineStartCapSlots(lineItems, preRenderedWidgets);
                    }
                    if (settings.powerline.enabled && settings.powerline.continueThemeAcrossLines) {
                        globalPowerlineThemeIndex = advanceGlobalPowerlineThemeIndex(globalPowerlineThemeIndex, preRenderedWidgets);
                    }
                }
            }
        }

        // Powerline segments cannot be re-flowed without losing their caps, so
        // powerline keeps the truncating behaviour.
        const availableWidth = resolveEffectiveTerminalWidth(terminalWidth, settings, context);
        if (overflow.hit && !settings.powerline.enabled && availableWidth && availableWidth > 0) {
            configBadgePrepended = false;
            renderCompactOutput(preRenderedLines, settings, availableWidth);
        } else {
            for (const outputLine of pendingLines)
                console.log(outputLine);
        }
    }

    // Defensive fallback: if no content line was emitted, ensure the warning is not lost
    if (configError && !configBadgePrepended) {
        console.log('\x1b[0m' + replaceSpacesForOutput(buildConfigWarningBadge(settings.colorLevel)));
    }

    // Check if there's an update message to display
    if (settings.updatemessage?.message
        && settings.updatemessage.message.trim() !== ''
        && settings.updatemessage.remaining
        && settings.updatemessage.remaining > 0) {
        // Display the message
        console.log(sanitizeTerminalText(settings.updatemessage.message));

        // Decrement the remaining count
        const newRemaining = settings.updatemessage.remaining - 1;

        // Update or remove the updatemessage
        if (newRemaining <= 0) {
            // Remove the entire updatemessage block
            const { updatemessage, ...newSettings } = settings;
            await saveSettings(newSettings);
        } else {
            // Update the remaining count
            await saveSettings({
                ...settings,
                updatemessage: {
                    ...settings.updatemessage,
                    remaining: newRemaining
                }
            });
        }
    }
}

function parseConfigArg(): string | undefined {
    const idx = process.argv.indexOf('--config');
    if (idx === -1)
        return undefined;
    const configPath = process.argv[idx + 1];
    if (!configPath || configPath.startsWith('--')) {
        console.error('--config requires a file path argument');
        process.exit(1);
    }
    process.argv.splice(idx, 2);
    return configPath;
}

async function handleHook(): Promise<void> {
    const input = await readStdin();
    handleHookInput(input);
}

function handleGitReviewRefresh(): boolean {
    const flagIndex = process.argv.indexOf(GIT_REVIEW_REFRESH_FLAG);
    if (flagIndex === -1) {
        return false;
    }

    const cwd = process.argv[flagIndex + 1];
    const mode = process.argv[flagIndex + 2];
    const lockPath = process.argv[flagIndex + 3];
    if (!cwd || (mode !== 'metadata' && mode !== 'checks') || !lockPath) {
        return true;
    }

    refreshGitReviewCacheFromCli(cwd, { includeChecks: mode === 'checks' }, lockPath);
    return true;
}

async function main() {
    // Detached cache refreshes re-enter this executable without reading stdin
    // or loading user settings. This mode intentionally emits no output.
    if (handleGitReviewRefresh()) {
        return;
    }

    // Print version and exit (#461). Standard CLI behavior, runs before any other mode.
    if (process.argv.includes('--version')) {
        console.log(getPackageVersion());
        process.exit(0);
    }

    // Parse --config before anything else
    initConfigPath(parseConfigArg());

    // Handle --hook mode (cross-platform hook handler for widgets)
    if (process.argv.includes('--hook')) {
        await handleHook();
        return;
    }

    // Check if we're in a piped/non-TTY environment first
    if (!process.stdin.isTTY) {
        ensureWindowsUtf8CodePage();

        // We're receiving piped input
        const input = await readStdin();
        if (input && input.trim() !== '') {
            try {
                const parsed: unknown = JSON.parse(input);

                // A wrapped statusLine command may have dropped --hook before this
                // process saw argv (see isDispatchableHookPayload above). Detect that
                // shape here and dispatch it the same way the explicit --hook mode
                // does, instead of falling through to status validation/rendering.
                if (isDispatchableHookPayload(parsed)) {
                    handleHookInput(input);
                    return;
                }

                // Widgets read the validated copy; custom commands get the JSON
                // as it arrived. Validation fails for anything but an object.
                const rawData = parsed as Record<string, unknown>;
                const result = StatusJSONSchema.safeParse(rawData);
                if (!result.success) {
                    console.error('Invalid status JSON format:', result.error.message);
                    process.exit(1);
                }

                await renderMultipleLines(result.data, rawData);
            } catch (error) {
                console.error('Error parsing JSON:', error);
                process.exit(1);
            }
        } else {
            console.error('No input received');
            process.exit(1);
        }
    } else {
        // Interactive mode - run TUI
        // With CCSTATUSLINE_DEV_RELOAD=1 this process only supervises: it runs
        // the TUI in child processes and restarts one whenever ctrl+r asks
        if (process.env.CCSTATUSLINE_DEV_RELOAD === '1') {
            const { getDevReloadMode, superviseDevReload } = await import('./utils/dev-reload');
            if (getDevReloadMode(process.env) === 'supervisor') {
                process.exit(await superviseDevReload(LAUNCH_ARGS));
            }
        }

        // Remove updatemessage before running TUI
        const settings = await loadSettings();
        if (settings.updatemessage) {
            const { updatemessage, ...newSettings } = settings;
            await saveSettings(newSettings);
        }
        // Imported lazily: the TUI pulls in ink/React/yoga-layout, which the
        // status line render path never touches. Claude Code re-runs this
        // binary every couple of seconds, so keeping that graph off the
        // render path is worth the dynamic import here.
        const { runTUI } = await import('./tui');
        runTUI();
    }
}

void main();
