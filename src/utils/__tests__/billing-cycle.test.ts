import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import {
    getBillingCycle,
    getMonthlyBudgetUsd,
    readOauthAccount,
    type OauthAccount
} from '../billing-cycle';

function account(subscriptionCreatedAt: string, billingType = 'stripe_subscription'): OauthAccount {
    return { billingType, subscriptionCreatedAt };
}

function iso(ms: number): string {
    return new Date(ms).toISOString();
}

describe('getBillingCycle', () => {
    it('runs from the latest anchor day to the next one, mid-month', () => {
        const cycle = getBillingCycle(account('2025-01-15T07:30:58Z'), Date.parse('2026-12-18T10:00:00Z'));
        expect(iso(cycle.startMs)).toBe('2026-12-15T07:30:58.000Z');
        expect(iso(cycle.endMs)).toBe('2027-01-15T07:30:58.000Z');
    });

    it('stays in the previous cycle before the anchor day', () => {
        const cycle = getBillingCycle(account('2025-01-15T07:30:58Z'), Date.parse('2026-12-10T10:00:00Z'));
        expect(iso(cycle.startMs)).toBe('2026-11-15T07:30:58.000Z');
        expect(iso(cycle.endMs)).toBe('2026-12-15T07:30:58.000Z');
    });

    it('starts a new cycle exactly at the anchor', () => {
        const cycle = getBillingCycle(account('2025-01-15T07:30:58Z'), Date.parse('2026-12-15T07:30:58Z'));
        expect(iso(cycle.startMs)).toBe('2026-12-15T07:30:58.000Z');
    });

    it('clamps anchor day 31 to the month length', () => {
        const feb = getBillingCycle(account('2025-01-31T12:00:00Z'), Date.parse('2026-02-28T13:00:00Z'));
        expect(iso(feb.startMs)).toBe('2026-02-28T12:00:00.000Z');
        expect(iso(feb.endMs)).toBe('2026-03-31T12:00:00.000Z');

        const apr = getBillingCycle(account('2025-01-31T12:00:00Z'), Date.parse('2026-04-30T13:00:00Z'));
        expect(iso(apr.startMs)).toBe('2026-04-30T12:00:00.000Z');
        expect(iso(apr.endMs)).toBe('2026-05-31T12:00:00.000Z');
    });

    it('gives Feb 29 in a leap year', () => {
        const cycle = getBillingCycle(account('2025-01-31T12:00:00Z'), Date.parse('2028-02-29T13:00:00Z'));
        expect(iso(cycle.startMs)).toBe('2028-02-29T12:00:00.000Z');
    });

    it('crosses the year boundary backwards', () => {
        const cycle = getBillingCycle(account('2025-01-15T07:30:58Z'), Date.parse('2027-01-02T00:00:00Z'));
        expect(iso(cycle.startMs)).toBe('2026-12-15T07:30:58.000Z');
        expect(iso(cycle.endMs)).toBe('2027-01-15T07:30:58.000Z');
    });

    it.each([
        { name: 'no account', value: null },
        { name: 'a non-stripe account', value: account('2025-01-15T07:30:58Z', 'apple_subscription') },
        { name: 'no anchor', value: { billingType: 'stripe_subscription' } },
        { name: 'an invalid anchor', value: account('not a date') }
    ])('uses the local calendar month with $name', ({ value }) => {
        const now = new Date(2026, 11, 18, 10, 0, 0).getTime();
        const cycle = getBillingCycle(value, now);
        expect(cycle.startMs).toBe(new Date(2026, 11, 1).getTime());
        expect(cycle.endMs).toBe(new Date(2027, 0, 1).getTime());
    });
});

describe('getMonthlyBudgetUsd', () => {
    it.each([
        { tier: 'default_claude_max_5x', expected: 100 },
        { tier: 'default_claude_max_20x', expected: 200 },
        { tier: 'default_claude_zero', expected: null },
        { tier: 'toString', expected: null },
        { tier: undefined, expected: null }
    ])('maps tier $tier to $expected', ({ tier, expected }) => {
        expect(getMonthlyBudgetUsd({ organizationRateLimitTier: tier })).toBe(expected);
    });

    it('has no budget without an account', () => {
        expect(getMonthlyBudgetUsd(null)).toBeNull();
    });

    it('lets the override win, with or without a known tier', () => {
        expect(getMonthlyBudgetUsd({ organizationRateLimitTier: 'default_claude_max_5x' }, 150)).toBe(150);
        expect(getMonthlyBudgetUsd(null, 75)).toBe(75);
    });
});

describe('readOauthAccount', () => {
    let dir: string;
    let previous: string | undefined;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billing-cycle-'));
        previous = process.env.CLAUDE_CONFIG_DIR;
    });

    afterEach(() => {
        if (previous === undefined) {
            delete process.env.CLAUDE_CONFIG_DIR;
        } else {
            process.env.CLAUDE_CONFIG_DIR = previous;
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('reads oauthAccount from the .claude.json inside CLAUDE_CONFIG_DIR', () => {
        fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { billingType: 'stripe_subscription', organizationRateLimitTier: 'default_claude_max_5x' } }));
        process.env.CLAUDE_CONFIG_DIR = dir;
        expect(readOauthAccount()).toEqual({ billingType: 'stripe_subscription', organizationRateLimitTier: 'default_claude_max_5x' });
    });

    it('reads null when the file is missing or has no oauthAccount', () => {
        process.env.CLAUDE_CONFIG_DIR = dir;
        expect(readOauthAccount()).toBeNull();
        fs.writeFileSync(path.join(dir, '.claude.json'), '{}');
        expect(readOauthAccount()).toBeNull();
    });
});
