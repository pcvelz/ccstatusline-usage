import type {
    DailyStateDeps,
    SpendLedger
} from './daily-state';
import {
    readDailyState,
    updateDailyState
} from './daily-state';

// API billing mode only: the session's cumulative cost (cost.total_cost_usd) is
// all Claude Code reports, so the money spent per day is rebuilt from the steps
// between renders. Each session's last value is kept to take the step against;
// the steps are added to the local calendar day they were seen on.

const DAY_BUCKETS_KEPT = 62;
const SESSION_KEPT_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The local calendar day of a timestamp, as `YYYY-MM-DD`. */
export function localDayKey(nowMs: number): string {
    const date = new Date(nowMs);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

function roundMoney(value: number): number {
    return Math.round(value * 1e6) / 1e6;
}

function pruneLedger(ledger: SpendLedger, nowMs: number): SpendLedger {
    const oldestDay = localDayKey(nowMs - DAY_BUCKETS_KEPT * DAY_MS);
    const oldestSession = localDayKey(nowMs - SESSION_KEPT_DAYS * DAY_MS);
    return {
        days: Object.fromEntries(Object.entries(ledger.days).filter(([day]) => day >= oldestDay)),
        sessions: Object.fromEntries(Object.entries(ledger.sessions).filter(([, entry]) => entry.seenDay >= oldestSession))
    };
}

/**
 * Adds the positive step since this session's last recorded cost to today's
 * bucket. A first sighting, or a value below the last one (a resumed session
 * whose counter restarted), counts in full. Never throws.
 */
export function recordSessionSpend(sessionId: string, cost: number, deps?: DailyStateDeps): void {
    if (!Number.isFinite(cost) || cost < 0 || sessionId === '') {
        return;
    }

    updateDailyState((state) => {
        const nowMs = deps?.now() ?? Date.now();
        const today = localDayKey(nowMs);
        const ledger: SpendLedger = state.ledger ?? { days: {}, sessions: {} };
        const last = ledger.sessions[sessionId]?.last;
        const step = last === undefined || cost < last ? cost : cost - last;

        const next: SpendLedger = {
            days: step > 0 ? { ...ledger.days, [today]: roundMoney((ledger.days[today] ?? 0) + step) } : ledger.days,
            sessions: { ...ledger.sessions, [sessionId]: { last: cost, seenDay: today } }
        };
        return { ...state, ledger: pruneLedger(next, nowMs) };
    }, deps);
}

/**
 * Money spent on or after a time, for the current billing cycle. The ledger
 * keeps whole local days, so the day containing the cycle start counts in full:
 * that day granularity at the boundary is accepted. Zero when nothing was recorded.
 *
 * Limitation: only the API spend of Claude Code sessions where ccstatusline
 * renders is counted. Use of the same key elsewhere (scripts, SDK apps,
 * headless `claude -p`) is not seen.
 */
export function readSpendSince(sinceMs: number, deps?: DailyStateDeps): number {
    const ledger = readDailyState(deps).ledger;
    if (!ledger) {
        return 0;
    }

    const sinceDay = localDayKey(sinceMs);
    const total = Object.entries(ledger.days)
        .filter(([day]) => day >= sinceDay)
        .reduce((sum, [, amount]) => sum + amount, 0);
    return roundMoney(total);
}
