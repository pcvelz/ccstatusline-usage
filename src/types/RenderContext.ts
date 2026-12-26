import type {
    BlockMetrics,
    SkillsMetrics
} from '../types';
import type { ApiBillingInfo } from '../utils/billing-cycle';
import type { LlamaSwapData } from '../utils/llama-swap-types';

import type { AccountEmailResult } from './AccountEmail';
import type { SessionForecast } from './SessionForecast';
import type { SpeedMetrics } from './SpeedMetrics';
import type { StatusJSON } from './StatusJSON';
import type { TokenMetrics } from './TokenMetrics';

export interface RenderUsageData {
    sessionUsage?: number;
    // API observation accepted in place of an idle session's payload.
    sessionUsageObservedAtMs?: number;
    sessionResetAt?: string;
    weeklyUsage?: number;
    weeklyResetAt?: string;
    weeklyPeriod?: 'month';
    weeklySonnetUsage?: number;
    weeklySonnetResetAt?: string;
    weeklyOpusUsage?: number;
    weeklyOpusResetAt?: string;
    weeklyFableUsage?: number;
    weeklyFableResetAt?: string;
    spendLimitUsage?: number;
    spendLimitUsedUsd?: number;
    spendLimitLimitUsd?: number;
    extraUsageEnabled?: boolean;
    extraUsageLimit?: number;
    extraUsageUsed?: number;
    extraUsageUtilization?: number;
    extraUsageCurrency?: string;
    extraUsageUsedToday?: number;
    apiSessionUsage?: number;
    error?: 'no-credentials' | 'timeout' | 'rate-limited' | 'api-error' | 'parse-error';
    provider?: 'anthropic' | 'kimi' | 'opencode' | null;
}

export interface ClaudeStatusRenderData {
    indicator?: string;
    incidents?: {
        impact: 'minor' | 'major' | 'critical';
        startMs: number;
        endMs: number | null;
    }[];
    error?: boolean;
}

export interface CompactionData {
    count: number;
    byTrigger: { auto: number; manual: number; unknown: number };
    tokensReclaimed: number;
}

export interface RenderContext {
    data?: StatusJSON;
    // Claude Code's JSON as it arrived, for Custom Command's stdin. The
    // validated `data` drops nested fields the schema doesn't list and turns
    // number strings into numbers.
    rawData?: Record<string, unknown>;
    tokenMetrics?: TokenMetrics | null;
    speedMetrics?: SpeedMetrics | null;
    windowedSpeedMetrics?: Record<string, SpeedMetrics> | null;
    usageData?: RenderUsageData | null;
    sessionForecast?: SessionForecast | null;
    claudeStatusData?: ClaudeStatusRenderData | null;
    accountEmail?: AccountEmailResult;  // Email of the account the live OAuth credentials belong to
    sessionDuration?: string | null;
    transcriptSessionName?: string | null;
    transcriptThinkingEffort?: { value: string; known: boolean } | null;
    blockMetrics?: BlockMetrics | null;
    skillsMetrics?: SkillsMetrics | null;
    compactionData?: CompactionData | null;
    terminalWidth?: number | null;
    isPreview?: boolean;
    minimalist?: boolean;
    gitCacheTtlSeconds?: number;
    customCommandCacheTtlSeconds?: number;
    gitReviewNeedsChecks?: boolean;
    lineIndex?: number;  // Index of the current line being rendered (for theme cycling)
    globalSeparatorIndex?: number;  // Global separator index that continues across lines

    // For git widget thresholds
    gitData?: {
        changedFiles?: number;
        insertions?: number;
        deletions?: number;
    };
    globalPowerlineThemeIndex?: number;  // Global powerline theme index that continues across lines
    globalPowerlineStartCapIndex?: number;  // Global start cap index across powerline flex segments and lines

    // Llama-swap slot data (populated by prefetch when llama-swap backend detected)
    llamaSwapData?: LlamaSwapData | null;

    // API billing mode: the cycle's spend, budget and end (see billing-cycle.ts)
    apiBilling?: ApiBillingInfo | null;

    // Called when a rendered line exceeds the available width, right before it
    // would be truncated, so the caller can re-flow widgets instead of cutting.
    onLineOverflow?: () => void;
}
