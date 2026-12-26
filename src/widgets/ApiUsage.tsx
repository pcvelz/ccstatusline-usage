import type React from 'react';

import type { RenderContext } from '../types/RenderContext';
import type { Settings } from '../types/Settings';
import type {
    CustomKeybind,
    Widget,
    WidgetEditorDisplay,
    WidgetEditorProps,
    WidgetItem
} from '../types/Widget';
import { isApiBilling } from '../utils/billing';
import { getContextWindowMetrics } from '../utils/context-window';
import { observeFiveHourPlan } from '../utils/five-hour-plan';
import { formatTokens } from '../utils/format-tokens';
import {
    getContextConfig,
    getModelContextIdentifier
} from '../utils/model-context';
import {
    getUsageErrorMessage,
    makeSplitUsageBar,
    resolveWeeklyUsageWindow
} from '../utils/usage';
import { resolveProvider } from '../utils/usage/resolver';
import { readWeeklyEstimate } from '../utils/weekly-estimate';

import {
    LOCALE_EDITOR_ACTION,
    renderUsageLocaleEditor
} from './shared/locale-editor';
import {
    formatCycleRemaining,
    formatMonthSpend,
    formatSpendValue
} from './shared/spend-format';
import {
    TIMEZONE_EDITOR_ACTION,
    renderUsageTimezoneEditor
} from './shared/timezone-editor';
import {
    getBarWidth,
    getDisplaySize,
    getUsageTimerCustomKeybinds,
    toggleUsageDateMode,
    toggleUsageHourFormat,
    type DisplaySize
} from './shared/usage-display';

export { getBarWidth, getDisplaySize };

const DARK_RED_OPEN = '\x1b[38;2;204;0;0m';
const DARK_RED_CLOSE = '\x1b[39m';

export function makeProgressBar(percent: number, width = getBarWidth('full')): string {
    const clamped = Math.min(100, Math.max(0, percent));
    const filled = Math.round((clamped / 100) * width);
    const empty = width - filled;
    return '[' + '█'.repeat(filled) + '░'.repeat(empty) + ']';
}

// True when the render context is fed by a llama-swap backend and the
// current lane is actively prefilling (prompt processing in progress).
export function isPrefillSlot(context: RenderContext): boolean {
    return context.llamaSwapData?.fetched === true
        && context.llamaSwapData.lane?.word === 'PREFILL';
}

// Prefill-progress bar used while a llama-swap slot is prefilling this
// session's prompt. The bar spans the chat's CURRENT context (full width =
// every token the prefill has to process): solid cells for the part already
// processed, ONE arrow head at the prefill front, empty cells for the rest.
// Same cell height everywhere (no shade glyphs): the arrow position is the
// progress. `prefillShare` is processed / chat context in percent.
export function makePrefillBar(prefillShare: number, width: number): string {
    const clamped = Math.min(100, Math.max(0, prefillShare));
    let filledDone = Math.round((clamped / 100) * width);

    // The arrow occupies a cell of its own and never leaves the bar.
    const lastArrowCell = Math.max(0, width - 1);
    if (filledDone > lastArrowCell)
        filledDone = lastArrowCell;

    const empty = Math.max(0, width - filledDone - 1);
    return '[' + '█'.repeat(filledDone) + '▶' + '░'.repeat(empty) + ']';
}

function formatUsageBar(label: string, shortLabel: string, percent: number, size: DisplaySize, decimals = 1): string {
    const bar = makeProgressBar(percent, getBarWidth(size));
    const display = Math.min(100, percent);
    return `${size === 'mobile' ? shortLabel : label}: ${bar} ${display.toFixed(decimals)}%`;
}

// Truncate (never round) to `decimals` places. The epsilon absorbs float error such
// as 0.29 * 100 = 28.999999999999996, which would otherwise floor one step too low.
export function truncateToDecimals(value: number, decimals: number): number {
    const factor = 10 ** decimals;
    return Math.floor(value * factor + 1e-9) / factor;
}

function formatSplitUsageBar(label: string, shortLabel: string, extraPercent: number, size: DisplaySize, extraUsed?: number, extraLimit?: number): string {
    const displayLabel = size === 'mobile' ? shortLabel : label;
    const suffix = extraUsed !== undefined && extraLimit !== undefined
        ? `${DARK_RED_OPEN}${formatCents(extraUsed)}/${formatCents(extraLimit)}${DARK_RED_CLOSE}`
        : '100.0%';

    if (size === 'mobile') {
        // Split bar is too cramped at 4 chars; use a plain full bar with used amount only
        const bar = makeProgressBar(100, getBarWidth(size));
        const mobileSuffix = extraUsed !== undefined
            ? `${DARK_RED_OPEN}${formatCents(extraUsed)}${DARK_RED_CLOSE}`
            : suffix;
        return `${displayLabel}: ${bar} ${mobileSuffix}`;
    }

    const bar = makeSplitUsageBar(extraPercent, getBarWidth(size));
    return `${displayLabel}: ${bar} ${suffix}`;
}

function computeExtraPercent(extraUsed: number, extraLimit: number): number {
    return extraLimit > 0 ? (extraUsed / extraLimit) * 100 : 0;
}

function getCurrencySymbol(): string {
    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz.startsWith('Europe/'))
            return '€';
    } catch {
        // Fall through to default
    }
    return '$';
}

function formatCents(cents: number): string {
    const symbol = getCurrencySymbol();
    return `${symbol}${(cents / 100).toFixed(2)}`;
}

function getModelId(context: RenderContext): string {
    const model = context.data?.model;
    return (typeof model === 'string' ? model : model?.id) ?? '';
}

// Session Usage Widget
// Ultra plans have no five-hour limit. Per item the bar is 'auto' (default: hidden once
// the plan is seen to have none, see five-hour-plan.ts), 'show' or 'hide'.
const FIVE_HOUR_MODE_KEY = 'fiveHourDisplay';
const CYCLE_FIVE_HOUR_MODE_ACTION = 'cycle-five-hour-mode';
type FiveHourMode = 'auto' | 'show' | 'hide';
const FIVE_HOUR_MODE_ORDER: FiveHourMode[] = ['auto', 'show', 'hide'];

function getFiveHourMode(item: WidgetItem): FiveHourMode {
    const value = item.metadata?.[FIVE_HOUR_MODE_KEY];
    return value === 'show' || value === 'hide' ? value : 'auto';
}

function cycleFiveHourMode(item: WidgetItem): WidgetItem {
    const next: FiveHourMode = FIVE_HOUR_MODE_ORDER[(FIVE_HOUR_MODE_ORDER.indexOf(getFiveHourMode(item)) + 1) % FIVE_HOUR_MODE_ORDER.length] ?? 'auto';
    const others = Object.entries(item.metadata ?? {}).filter(([key]) => key !== FIVE_HOUR_MODE_KEY);
    // Auto is the default, so it is stored as the absence of the key
    const metadata: Record<string, string> = Object.fromEntries(next === 'auto' ? others : [...others, [FIVE_HOUR_MODE_KEY, next]]);
    return { ...item, metadata: Object.keys(metadata).length > 0 ? metadata : undefined };
}

export class SessionUsageWidget implements Widget {
    getDefaultColor(): string { return 'brightBlue'; }
    getDescription(): string { return 'Shows daily/session API usage percentage. In API billing mode (CCSTATUSLINE_BILLING=api): this session\'s cost; it counts only Claude Code sessions where ccstatusline renders'; }
    getDisplayName(): string { return 'Session Usage'; }
    getCategory(): string { return 'API Usage'; }

    getEditorDisplay(item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName(), modifierText: `(${getFiveHourMode(item)})` };
    }

    handleEditorAction(action: string, item: WidgetItem): WidgetItem | null {
        return action === CYCLE_FIVE_HOUR_MODE_ACTION ? cycleFiveHourMode(item) : null;
    }

    getCustomKeybinds(_item?: WidgetItem): CustomKeybind[] {
        return [{ key: 'a', label: '(a)uto/show/hide', action: CYCLE_FIVE_HOUR_MODE_ACTION }];
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        if (context.isPreview)
            return 'Session: [███░░░░░░░░░░░░] 20%';

        // API-billed: the session's cost stands in for the plan bar
        if (isApiBilling()) {
            const cost = context.data?.cost?.total_cost_usd;
            return cost === undefined ? null : formatSpendValue(item, context, settings, 'Session', 'S', cost);
        }

        // A valid session value renders even when the same response carries an error
        // for another window; the error only stands in for a missing value.
        const data = context.usageData ?? {};
        if (data.sessionUsage === undefined)
            return data.error ? getUsageErrorMessage(data.error) : null;

        const provider = resolveProvider(getModelId(context)).name;
        if (provider === 'null')
            return null;

        // Observed on every Anthropic render, whatever the mode, so the judgement is
        // ready when the mode is switched to auto. Other providers' 5-hour windows
        // say nothing about Anthropic plans.
        const noFiveHourLimit = provider === 'anthropic'
            && observeFiveHourPlan(data.weeklyUsage, data.sessionUsage);
        const mode = getFiveHourMode(item);
        if (mode === 'hide' || (mode === 'auto' && noFiveHourLimit))
            return null;

        const size = getDisplaySize(context);

        const extraUsed = data.extraUsageUsed;
        const extraLimit = data.extraUsageLimit;
        if (
            data.extraUsageEnabled === true
            && extraUsed !== undefined
            && extraLimit !== undefined
            && data.sessionUsage >= 100
            && (data.weeklyUsage === undefined || data.weeklyUsage < 100)
        ) {
            const extraPercent = computeExtraPercent(extraUsed, extraLimit);
            return formatSplitUsageBar('Session', 'S', extraPercent, size, extraUsed, extraLimit);
        }

        return formatUsageBar('Session', 'S', data.sessionUsage, size);
    }

    supportsRawValue(): boolean { return false; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}

// Weekly Usage Widget
export class WeeklyUsageWidget implements Widget {
    getDefaultColor(): string { return 'brightBlue'; }
    getDescription(): string { return 'Shows weekly API usage percentage. In API billing mode (CCSTATUSLINE_BILLING=api): this billing month\'s spend against its budget. It counts only the API spend of Claude Code sessions where ccstatusline renders; use of the same key elsewhere (scripts, SDK apps, headless claude -p) is not seen'; }
    getDisplayName(): string { return 'Weekly Usage'; }
    getCategory(): string { return 'API Usage'; }

    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        if (context.isPreview)
            return 'Weekly: [██░░░░░░░░░░░░░] 12%';

        // API-billed: the billing cycle's spend against its budget replaces the weekly limit
        if (isApiBilling()) {
            return context.apiBilling ? formatMonthSpend(item, context, settings, context.apiBilling) : null;
        }

        const data = context.usageData ?? {};
        // A valid weekly value renders even when the same response carries an error
        // for another window; the error only stands in for a missing value.
        if (data.weeklyUsage === undefined)
            return data.error ? getUsageErrorMessage(data.error) : null;

        const size = getDisplaySize(context);

        if (resolveProvider(getModelId(context)).name === 'null')
            return null;

        const extraUsed = data.extraUsageUsed;
        const extraLimit = data.extraUsageLimit;
        if (
            data.extraUsageEnabled === true
            && extraUsed !== undefined
            && extraLimit !== undefined
            && data.weeklyUsage >= 100
        ) {
            const extraPercent = computeExtraPercent(extraUsed, extraLimit);
            return formatSplitUsageBar('Weekly', 'W', extraPercent, size, extraUsed, extraLimit);
        }

        // The whole-number digit is always the existing weekly source. The estimator adds only
        // the digit after the comma, and only when its whole part agrees with that source.
        const estimate = settings.weeklyEstimate && Number.isInteger(data.weeklyUsage)
            ? readWeeklyEstimate(data.weeklyUsage)
            : null;
        // Truncate, never round: the whole digit must stay the API value, so 5.96 shows 5.9, not 6.0.
        const weeklyPercent = estimate !== null && Math.floor(estimate) === data.weeklyUsage
            ? truncateToDecimals(estimate, settings.weeklyEstimateDecimals)
            : data.weeklyUsage;
        const isMonthPeriod = context.usageData?.weeklyPeriod === 'month';
        return formatUsageBar(isMonthPeriod ? 'Month' : 'Weekly', isMonthPeriod ? 'Mo' : 'W', weeklyPercent, size, settings.weeklyEstimateDecimals);
    }

    supportsRawValue(): boolean { return false; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}

// Reset Timer Widget — shows extra usage spending when weekly limit is reached, otherwise reset timer
export class ResetTimerWidget implements Widget {
    getDefaultColor(): string { return 'brightBlue'; }
    getDescription(): string { return 'Shows extra usage spending or time until limit reset. In API billing mode (CCSTATUSLINE_BILLING=api): time left in the billing month'; }
    getDisplayName(): string { return 'Reset Timer'; }
    getCategory(): string { return 'API Usage'; }

    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    render(_item: WidgetItem, context: RenderContext, _settings: Settings): string | null {
        if (context.isPreview)
            return '4:30 hr';

        // API-billed: time left in the billing cycle
        if (isApiBilling()) {
            return context.apiBilling ? formatCycleRemaining(context.apiBilling.cycleEndMs - Date.now()) : null;
        }

        const data = context.usageData ?? {};
        if (resolveProvider(getModelId(context)).name === 'null')
            return null;

        // When extra usage is active (weekly limit reached), show the WEEKLY reset time.
        // Session hitting 100% alone doesn't count — session resets on its own 5-hour cycle,
        // so keep showing the session timer until weekly is also exhausted.
        // No [1m] model charges extra usage anymore (all context-window betas are included in-plan).
        const extraActive = data.weeklyPeriod !== 'month'
            && data.extraUsageEnabled && data.extraUsageUsed !== undefined && data.extraUsageLimit !== undefined
            && data.weeklyUsage !== undefined && data.weeklyUsage >= 100;

        if (extraActive) {
            const weeklyWindow = resolveWeeklyUsageWindow(data);
            if (weeklyWindow) {
                const hours = Math.floor(weeklyWindow.remainingMs / (1000 * 60 * 60));
                const minutes = Math.floor((weeklyWindow.remainingMs % (1000 * 60 * 60)) / (1000 * 60));
                return `${hours}:${minutes.toString().padStart(2, '0')} hr`;
            }
            // No weekly reset data — fall through to session timer below.
        }

        // The session timer needs its reset time; the error only stands in for a missing one
        if (!data.sessionResetAt)
            return data.error ? getUsageErrorMessage(data.error) : null;

        try {
            const resetTime = new Date(data.sessionResetAt).getTime();
            const now = Date.now();
            const diffMs = resetTime - now;

            if (diffMs <= 0)
                return '0:00 hr';

            const hours = Math.floor(diffMs / (1000 * 60 * 60));
            const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
            return `${hours}:${minutes.toString().padStart(2, '0')} hr`;
        } catch {
            return null;
        }
    }

    handleEditorAction(action: string, item: WidgetItem): WidgetItem | null {
        if (action === 'toggle-date') {
            return toggleUsageDateMode(item);
        }
        if (action === 'toggle-hour-format') {
            return toggleUsageHourFormat(item);
        }
        return null;
    }

    getCustomKeybinds(item?: WidgetItem): CustomKeybind[] {
        // Reset Timer always renders a plain "H:MM hr" duration — it honours neither a
        // progress/bar mode nor a compact mode. Opt out of the (p)rogress and (s)hort
        // toggles: their actions are unhandled here, and advertising an action the widget
        // can't service soft-locks the items editor (blank screen that swallows all input,
        // including ESC). The remaining keys (t/h/z/l) are handled or open real editors.
        return getUsageTimerCustomKeybinds(item, {
            includeProgress: false,
            includeCompact: false,
            includeDate: true,
            includeHourFormat: true,
            includeLocale: true,
            includeTimezone: true
        });
    }

    renderEditor(props: WidgetEditorProps): React.ReactElement | null {
        if (props.action === LOCALE_EDITOR_ACTION) {
            return renderUsageLocaleEditor(props);
        }
        if (props.action === TIMEZONE_EDITOR_ACTION) {
            return renderUsageTimezoneEditor(props);
        }
        return null;
    }

    supportsRawValue(): boolean { return false; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}

// Context Bar Widget (enhanced context display)
export class ContextBarWidget implements Widget {
    getDefaultColor(): string { return 'blue'; }
    getDescription(): string { return 'Shows context usage as a progress bar'; }
    getDisplayName(): string { return 'Context Bar'; }
    getCategory(): string { return 'API Usage'; }

    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    render(_item: WidgetItem, context: RenderContext, _settings: Settings): string | null {
        if (context.isPreview)
            return 'Context: [████░░░░░░░░░░░] 50k/200k (25%)';

        const cw = context.data?.context_window;
        if (!cw)
            return null;

        // Window-size precedence lives in getContextConfig: an authoritative
        // live context_window_size wins; the model-context.json mapping only
        // backfills the CLI's 200000 default (Ollama-style configs) and fresh
        // sessions with no live size.
        const modelId = getModelContextIdentifier(context.data?.model);
        const total = getContextConfig(modelId, Number(cw.context_window_size) || null).maxTokens;

        // Context length comes from the shared metrics (fresh input plus cache, no
        // output tokens), so this widget agrees with the other context widgets. When
        // the live payload has no usable usage (e.g. a local model before Claude Code
        // flushes token accounting), fall back to the transcript instead of "0k/200k".
        let used = getContextWindowMetrics(context.data).contextLengthTokens;
        if (used === null && context.tokenMetrics) {
            used = context.tokenMetrics.contextLength;
        }
        // A fresh session reports a window but no usage yet: show the window at 0k
        // rather than hiding the bar.
        if (used === null && Number(cw.context_window_size) > 0) {
            used = 0;
        }

        if (Number.isNaN(total) || used === null)
            return null;

        const percent = total > 0 ? Math.min(100, (used / total) * 100) : 0;

        const usedK = Math.round(used / 1000);
        const totalStr = formatTokens(total, {}, 0);

        const size = getDisplaySize(context);
        // While the slot is prefilling, the widget reads as prefill progress:
        // label Prefill, the bar spans the chat context with an arrow at the
        // prefill front, numbers <prefilled>k/<chat context>k and the percent
        // is the prefilled share. It reverts to the Context reading the
        // moment the word changes.
        if (isPrefillSlot(context)) {
            const prefilled = Math.max(0, context.llamaSwapData?.lane?.contextUsed ?? 0);
            // Contract mode: progress is already computed server-side
            // ((cached + processed) / promptTotal) - render it verbatim, no
            // client-side ratio math. Fallback mode has no progress field,
            // so the widget derives its own share from the chat's own
            // context accounting (the pre-contract stop-gap behaviour).
            const contractProgress = context.llamaSwapData?.lane?.progress;
            const prefillShare = typeof contractProgress === 'number'
                ? Math.min(100, Math.max(0, contractProgress * 100))
                : (used > 0 ? Math.min(100, (prefilled / used) * 100) : 0);
            const label = size === 'mobile' ? 'P' : 'Prefill';
            const suffix = size === 'mobile' ? '' : ` (${Math.round(prefillShare)}%)`;
            return `${label}: ${makePrefillBar(prefillShare, getBarWidth(size))} ${Math.round(prefilled / 1000)}k/${usedK}k${suffix}`;
        }
        const bar = makeProgressBar(percent, getBarWidth(size));
        const label = size === 'mobile' ? 'C' : 'Context';
        const suffix = size === 'mobile' ? '' : ` (${Math.round(percent)}%)`;
        return `${label}: ${bar} ${usedK}k/${totalStr}${suffix}`;
    }

    supportsRawValue(): boolean { return false; }
    supportsColors(_item: WidgetItem): boolean { return true; }
}
