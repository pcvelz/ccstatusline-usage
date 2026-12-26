import { z } from 'zod';

export const FIVE_HOUR_BLOCK_MS = 5 * 60 * 60 * 1000;
export const SEVEN_DAY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const UsageErrorSchema = z.enum(['no-credentials', 'timeout', 'rate-limited', 'api-error', 'parse-error']);
export type UsageError = z.infer<typeof UsageErrorSchema>;

export interface UsageData {
    sessionUsage?: number;  // five_hour.utilization (percentage)
    sessionUsageObservedAtMs?: number; // accepted idle refresh's fetch time; per render, never cached
    sessionResetAt?: string; // five_hour.resets_at
    weeklyUsage?: number;   // seven_day.utilization (percentage)
    weeklyResetAt?: string; // seven_day.resets_at
    /** 'month' when the weekly fields hold a monthly quota (kimi monthly fallback). */
    weeklyPeriod?: 'month';
    weeklySonnetUsage?: number;   // seven_day_sonnet.utilization (percentage)
    weeklySonnetResetAt?: string; // seven_day_sonnet.resets_at
    weeklyOpusUsage?: number;     // seven_day_opus.utilization (percentage)
    weeklyOpusResetAt?: string;   // seven_day_opus.resets_at
    weeklyFableUsage?: number;    // limits[] weekly_scoped entry where scope.model.display_name === 'Fable'
    weeklyFableResetAt?: string;
    spendLimitUsage?: number;      // rate_limits.spend_limit.used_percentage (statusline payload only)
    spendLimitUsedUsd?: number;    // rate_limits.spend_limit.used_usd
    spendLimitLimitUsd?: number;   // rate_limits.spend_limit.limit_usd
    extraUsageEnabled?: boolean;
    extraUsageLimit?: number;      // in cents (divide by 100 for dollars)
    extraUsageUsed?: number;       // in cents (divide by 100 for dollars)
    extraUsageUtilization?: number; // percentage 0-100
    extraUsageCurrency?: string;   // ISO 4217 currency code (e.g. 'USD', 'EUR')
    extraUsageUsedToday?: number;  // in cents, spent since 00:00 UTC; worked out per render, never cached
    apiSessionUsage?: number;      // the usage API's own sessionUsage, never rate_limits'; see usage-prefetch.ts
    error?: UsageError;
    provider?: 'anthropic' | 'kimi' | 'opencode' | null;
}

export interface UsageWindowMetrics {
    sessionDurationMs: number;
    elapsedMs: number;
    remainingMs: number;
    elapsedPercent: number;
    remainingPercent: number;
}

// Fields a usage fetch can supply and the cache stores. extraUsageUsedToday is
// worked out from them per render, so it can't be required from a fetch.
export type UsageDataField = Exclude<keyof UsageData, 'error' | 'extraUsageUsedToday' | 'apiSessionUsage' | 'sessionUsageObservedAtMs' | 'weeklyPeriod'>;

// Fields that exist only in the statusline payload, never in the usage API
// response or its on-disk cache.
export type StatuslineOnlyUsageField = 'spendLimitUsage' | 'spendLimitUsedUsd' | 'spendLimitLimitUsd';

// TypeScript can't narrow `target[field] = value` when `field` is a plain
// UsageDataField union at the call site (it can't prove `value`'s type
// matches whichever union member `field` happens to be), but it can when both
// are tied to the same generic `K` here. Shared because both usage-fetch.ts
// and usage-prefetch.ts need to assign UsageData fields by a dynamic key.
export function setUsageField<K extends UsageDataField>(target: Partial<UsageData>, field: K, value: UsageData[K]): void {
    target[field] = value;
}

// Single source of truth for per-model weekly usage buckets. Every place that
// used to hand-list models (the widget registry, API/cache schemas, and
// rate-limits extractor) now derives from this array, so adding or renaming a
// model bucket can't desync one of those spots from the others.
export interface WeeklyModelUsageBucket {
    widgetType: string;
    // Stable id persisted in user configs as the Weekly Pace `source` value.
    // Deliberately NOT derived from modelDisplayName: that string exists to
    // match limits[].scope.model.display_name and may be retuned when the API
    // changes, which would silently invalidate every saved config.
    paceSourceId: string;
    // As of 2026-07, /api/oauth/usage reports per-model weekly usage as an
    // entry in its `limits` array (kind: "weekly_scoped", matched by
    // scope.model.display_name), not as a flat bucket -- the older
    // seven_day_sonnet/seven_day_opus-style flat keys were observed returning
    // null even for models with real usage. modelDisplayName drives that
    // limits[] lookup; apiBucketKey is present only for models that also have
    // a legacy flat API/statusline bucket.
    modelDisplayName: string; // e.g. "Sonnet", matched case-insensitively against limits[].scope.model.display_name
    apiBucketKey?: string; // legacy flat key, e.g. "seven_day_sonnet"
    usageField: Exclude<UsageDataField, StatuslineOnlyUsageField>;
    resetField: Exclude<UsageDataField, StatuslineOnlyUsageField>;
}

export const WEEKLY_MODEL_USAGE_BUCKETS: readonly WeeklyModelUsageBucket[] = [
    { widgetType: 'weekly-sonnet-usage', paceSourceId: 'sonnet', modelDisplayName: 'Sonnet', apiBucketKey: 'seven_day_sonnet', usageField: 'weeklySonnetUsage', resetField: 'weeklySonnetResetAt' },
    { widgetType: 'weekly-opus-usage', paceSourceId: 'opus', modelDisplayName: 'Opus', apiBucketKey: 'seven_day_opus', usageField: 'weeklyOpusUsage', resetField: 'weeklyOpusResetAt' },
    { widgetType: 'weekly-fable-usage', paceSourceId: 'fable', modelDisplayName: 'Fable', usageField: 'weeklyFableUsage', resetField: 'weeklyFableResetAt' }
];

// Reading a UsageData field by a dynamic key gives a union of every field
// type, so callers that know which shape they want narrow it here instead of
// casting at each call site.
export function getUsageNumberField(data: UsageData, field: UsageDataField): number | undefined {
    const value = data[field];
    return typeof value === 'number' ? value : undefined;
}

export function getUsageStringField(data: UsageData, field: UsageDataField): string | undefined {
    const value = data[field];
    return typeof value === 'string' ? value : undefined;
}

// Which weekly bucket the Weekly Pace widget measures. The overall seven-day
// bucket is the default; the per-model entries are derived from
// WEEKLY_MODEL_USAGE_BUCKETS so a new model bucket gets a pace source for free.
export interface WeeklyPaceSource {
    id: string;
    modelName?: string; // absent for the overall weekly bucket
    usageField: UsageDataField;
    resetField: UsageDataField;
}

const OVERALL_WEEKLY_PACE_SOURCE: WeeklyPaceSource = { id: 'weekly', usageField: 'weeklyUsage', resetField: 'weeklyResetAt' };

export const WEEKLY_PACE_SOURCES: readonly WeeklyPaceSource[] = [
    OVERALL_WEEKLY_PACE_SOURCE,
    ...WEEKLY_MODEL_USAGE_BUCKETS.map(bucket => ({
        id: bucket.paceSourceId,
        modelName: bucket.modelDisplayName,
        usageField: bucket.usageField,
        resetField: bucket.resetField
    }))
];

// An unknown id falls back to the overall bucket, so a config written by a
// newer build that knows more sources still renders instead of disappearing.
export function getWeeklyPaceSource(id: string | undefined): WeeklyPaceSource {
    return WEEKLY_PACE_SOURCES.find(source => source.id === id) ?? OVERALL_WEEKLY_PACE_SOURCE;
}

// Cycles from the *effective* source, so an unset or unknown id advances to
// the entry after the overall bucket rather than landing back on it.
// Placeholder filtering happens once, in usage-fetch (isPlaceholderUsageApiLimit):
// a defined field is a real reading. Since upstream #534 a model-scoped 0% with
// no resets_at is real zero usage (the model is simply unused this window), so
// a per-model pace built on it is truthful and must not be hidden here.
export function hasTrustworthyPaceUsage(data: UsageData, source: WeeklyPaceSource): boolean {
    return getUsageNumberField(data, source.usageField) !== undefined;
}

export function getNextWeeklyPaceSourceId(id: string | undefined): string {
    const current = getWeeklyPaceSource(id);
    const index = WEEKLY_PACE_SOURCES.findIndex(source => source.id === current.id);
    const next = WEEKLY_PACE_SOURCES[(index + 1) % WEEKLY_PACE_SOURCES.length];
    return next?.id ?? OVERALL_WEEKLY_PACE_SOURCE.id;
}
