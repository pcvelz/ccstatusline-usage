import * as fs from 'node:fs';

import type { Settings } from '../types/Settings';

import { getClaudeJsonPath } from './claude-settings';
import {
    readSpendSince,
    recordSessionSpend
} from './spend-ledger';

// API billing mode: the "month" a session's spend is measured over is the
// subscription's billing cycle when Claude Code's .claude.json says when it
// began, else the local calendar month.

export interface OauthAccount {
    billingType?: string;
    subscriptionCreatedAt?: string;
    organizationRateLimitTier?: string;
}

export interface BillingCycle {
    startMs: number;
    endMs: number;
}

const TIER_BUDGETS_USD: Record<string, number> = {
    default_claude_max_5x: 100,
    default_claude_max_20x: 200
};

/** Claude Code's oauthAccount, read from the same .claude.json the account email widget reads. */
export function readOauthAccount(): OauthAccount | null {
    try {
        const data = JSON.parse(fs.readFileSync(getClaudeJsonPath(), 'utf-8')) as { oauthAccount?: unknown };
        const account = data.oauthAccount;
        return typeof account === 'object' && account !== null ? account : null;
    } catch {
        return null;
    }
}

function daysInUtcMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

// The anchor's day and UTC time of day in the given month, the day clamped to
// the month's length (day 31 gives Feb 28/29 and Apr 30).
function anchorIn(anchor: Date, year: number, month: number): number {
    const normalized = new Date(Date.UTC(year, month, 1));
    const y = normalized.getUTCFullYear();
    const m = normalized.getUTCMonth();
    const day = Math.min(anchor.getUTCDate(), daysInUtcMonth(y, m));
    return Date.UTC(y, m, day, anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds());
}

export function getBillingCycle(account: OauthAccount | null, nowMs: number = Date.now()): BillingCycle {
    const anchor = account?.billingType === 'stripe_subscription' && account.subscriptionCreatedAt
        ? new Date(account.subscriptionCreatedAt)
        : null;

    if (anchor === null || Number.isNaN(anchor.getTime())) {
        const now = new Date(nowMs);
        return {
            startMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
            endMs: new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime()
        };
    }

    const now = new Date(nowMs);
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const startMonth = anchorIn(anchor, year, month) <= nowMs ? month : month - 1;
    return {
        startMs: anchorIn(anchor, year, startMonth),
        endMs: anchorIn(anchor, year, startMonth + 1)
    };
}

export interface ApiBillingInfo {
    /** Money spent in the current cycle, by Claude Code sessions ccstatusline rendered for. */
    spentUsd: number;
    budgetUsd: number | null;
    cycleEndMs: number;
}

/**
 * Once per render in API mode: records the session's cost, then resolves the
 * cycle's spend, budget and end. Only API spend of Claude Code sessions where
 * ccstatusline renders is counted; use of the same key elsewhere (scripts, SDK
 * apps, headless `claude -p`) is not seen.
 */
export function resolveApiBilling(settings: Settings, sessionId: string | undefined, cost: number | undefined, nowMs: number = Date.now()): ApiBillingInfo {
    if (sessionId !== undefined && cost !== undefined) {
        recordSessionSpend(sessionId, cost);
    }

    const account = readOauthAccount();
    const cycle = getBillingCycle(account, nowMs);
    return {
        spentUsd: readSpendSince(cycle.startMs),
        budgetUsd: getMonthlyBudgetUsd(account, settings.apiBilling?.monthlyBudgetUsd),
        cycleEndMs: cycle.endMs
    };
}

/** The configured monthly budget, else the plan tier's default; null when neither applies. */
export function getMonthlyBudgetUsd(account: OauthAccount | null, override?: number): number | null {
    if (override !== undefined && override > 0) {
        return override;
    }

    const tier = account?.organizationRateLimitTier;
    return tier !== undefined && Object.hasOwn(TIER_BUDGETS_USD, tier) ? TIER_BUDGETS_USD[tier] ?? null : null;
}
