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

import type { DailyStateDeps } from '../daily-state';
import {
    localDayKey,
    readSpendSince,
    recordSessionSpend
} from '../spend-ledger';

let dir: string;
let nowMs: number;

function makeDeps(): DailyStateDeps {
    return {
        readFileSync: p => fs.readFileSync(p, 'utf-8'),
        writeFileSync: (p, data) => { fs.writeFileSync(p, data, 'utf-8'); },
        renameSync: (from, to) => { fs.renameSync(from, to); },
        unlinkSync: (p) => { fs.unlinkSync(p); },
        readdirSync: p => fs.readdirSync(p),
        statSync: p => fs.statSync(p),
        mkdirSync: (p) => { fs.mkdirSync(p, { recursive: true }); },
        now: () => nowMs,
        statePath: path.join(dir, 'daily.json')
    };
}

interface StateFile {
    spend: Record<string, unknown>;
    ledger: { days: Record<string, number>; sessions: Record<string, unknown> };
}

function readState(deps: DailyStateDeps): StateFile {
    return JSON.parse(fs.readFileSync(deps.statePath, 'utf-8')) as StateFile;
}

// Local noon, so the local day never differs from the one named
function at(year: number, month: number, day: number): number {
    return new Date(year, month - 1, day, 12, 0, 0).getTime();
}

describe('spend ledger', () => {
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-ledger-'));
        nowMs = at(2026, 12, 18);
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('reads null before anything was recorded', () => {
        expect(readSpendSince(0, makeDeps())).toBe(0);
    });

    it('counts a first sighting in full', () => {
        const deps = makeDeps();
        recordSessionSpend('a', 4.33, deps);
        expect(readSpendSince(0, deps)).toBe(4.33);
    });

    it('adds only the step since the last value', () => {
        const deps = makeDeps();
        recordSessionSpend('a', 4, deps);
        recordSessionSpend('a', 6.5, deps);
        recordSessionSpend('a', 6.5, deps);
        expect(readSpendSince(0, deps)).toBe(6.5);
    });

    it('counts a lower value as fresh spend (a resumed session)', () => {
        const deps = makeDeps();
        recordSessionSpend('a', 10, deps);
        recordSessionSpend('a', 3, deps);
        expect(readSpendSince(0, deps)).toBe(13);
        recordSessionSpend('a', 5, deps);
        expect(readSpendSince(0, deps)).toBe(15);
    });

    it('keeps two sessions apart', () => {
        const deps = makeDeps();
        recordSessionSpend('a', 4, deps);
        recordSessionSpend('b', 1, deps);
        recordSessionSpend('a', 5, deps);
        recordSessionSpend('b', 3, deps);
        expect(readSpendSince(0, deps)).toBe(8);
    });

    it('starts a new day bucket at the local day rollover', () => {
        const deps = makeDeps();
        recordSessionSpend('a', 4, deps);
        nowMs = at(2026, 12, 19);
        recordSessionSpend('a', 6, deps);
        expect(readSpendSince(nowMs, deps)).toBe(2);
        expect(readSpendSince(at(2026, 12, 1), deps)).toBe(6);
    });

    it('leaves days before the cycle start out of the sum', () => {
        const deps = makeDeps();
        nowMs = at(2026, 11, 30);
        recordSessionSpend('a', 50, deps);
        nowMs = at(2026, 12, 1);
        recordSessionSpend('b', 7, deps);
        expect(readSpendSince(at(2026, 12, 1), deps)).toBe(7);
    });

    it('prunes day buckets after 62 days and sessions unseen for 2 days', () => {
        const deps = makeDeps();
        nowMs = at(2026, 8, 1);
        recordSessionSpend('old', 5, deps);
        nowMs = at(2026, 12, 18);
        recordSessionSpend('new', 1, deps);

        const ledger = readState(deps).ledger;
        expect(Object.keys(ledger.days)).toEqual([localDayKey(nowMs)]);
        expect(Object.keys(ledger.sessions)).toEqual(['new']);
    });

    it('keeps the spend section of the state file', () => {
        const deps = makeDeps();
        fs.writeFileSync(deps.statePath, JSON.stringify({
            version: 1,
            spend: { acct: { day: '2026-12-18', baselineUsed: 1, lastSeenDay: '2026-12-18', lastSeenUsed: 2, lastSeenAt: nowMs } }
        }));
        recordSessionSpend('a', 1, deps);
        const state = readState(deps);
        expect(Object.keys(state.spend)).toEqual(['acct']);
        expect(state.ledger.days[localDayKey(nowMs)]).toBe(1);
    });

    it('ignores invalid input', () => {
        const deps = makeDeps();
        recordSessionSpend('', 1, deps);
        recordSessionSpend('a', Number.NaN, deps);
        recordSessionSpend('a', -1, deps);
        expect(fs.existsSync(deps.statePath)).toBe(false);
    });
});
