import type {
    RenderContext,
    RenderUsageData
} from '../types/RenderContext';
import { formatLimitTimerCompact } from '../utils/usage';
import { getWeeklyLimitInMs } from '../utils/weekly-limit';

import { LimitTimerWidget } from './shared/limit-timer-widget';

export type WeeklyLimitWindow = 'weekly' | 'fable-weekly';

interface WeeklyLimitWindowConfig {
    label: string;
    compactLabel: string;
    displayName: string;
    description: string;
    previewLimitInMs: number;
    usageField: 'weeklyUsage' | 'weeklyFableUsage';
    // The first of these with a value. Fable's window resets with the
    // all-models one when the API sends no reset of its own, as Weekly Fable
    // Usage's time cursor assumes.
    resetFields: readonly ('weeklyResetAt' | 'weeklyFableResetAt')[];
}

const HOUR_MS = 60 * 60 * 1000;

const WEEKLY_LIMIT_WINDOWS: Record<WeeklyLimitWindow, WeeklyLimitWindowConfig> = {
    'weekly': {
        label: 'Weekly 100% in: ',
        compactLabel: 'W 100% in: ',
        displayName: 'Weekly Limit Timer',
        description: 'Time until the 7-day limit at this week\'s average pace; shown only when that comes before the reset',
        previewLimitInMs: 37 * HOUR_MS,
        usageField: 'weeklyUsage',
        resetFields: ['weeklyResetAt']
    },
    'fable-weekly': {
        label: 'Fable 100% in: ',
        compactLabel: 'F 100% in: ',
        displayName: 'Weekly Fable Limit Timer',
        description: 'Time until the Fable-only 7-day limit at this week\'s average pace; shown only when that comes before the reset',
        previewLimitInMs: 52 * HOUR_MS,
        usageField: 'weeklyFableUsage',
        resetFields: ['weeklyFableResetAt', 'weeklyResetAt']
    }
};

function getResetAt(data: RenderUsageData, config: WeeklyLimitWindowConfig): string | undefined {
    for (const field of config.resetFields) {
        if (data[field] !== undefined) {
            return data[field];
        }
    }
    return undefined;
}

// The limit timers for the 7-day windows: all models by default, or Fable alone
export class WeeklyLimitTimerWidget extends LimitTimerWidget {
    protected readonly label: string;
    protected readonly compactLabel: string;
    protected readonly previewLimitInMs: number;
    private readonly config: WeeklyLimitWindowConfig;

    constructor(window: WeeklyLimitWindow = 'weekly') {
        super();
        this.config = WEEKLY_LIMIT_WINDOWS[window];
        this.label = this.config.label;
        this.compactLabel = this.config.compactLabel;
        this.previewLimitInMs = this.config.previewLimitInMs;
    }

    getDescription(): string { return this.config.description; }
    getDisplayName(): string { return this.config.displayName; }

    protected override formatCompactDuration(limitInMs: number): string {
        return formatLimitTimerCompact(limitInMs);
    }

    protected getLimitInMs(context: RenderContext): number | null {
        const data = context.usageData ?? {};
        if (data.weeklyPeriod === 'month') {
            return null;
        }
        const percent = data[this.config.usageField];
        const resetAt = getResetAt(data, this.config);
        if (percent === undefined || resetAt === undefined) {
            return null;
        }

        return getWeeklyLimitInMs({ percent, nowMs: Date.now(), resetAtMs: Date.parse(resetAt) });
    }
}
