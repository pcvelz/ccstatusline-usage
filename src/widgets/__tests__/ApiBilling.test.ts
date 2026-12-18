import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import type { RenderContext } from '../../types/RenderContext';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import {
    ResetTimerWidget,
    SessionUsageWidget,
    WeeklyUsageWidget
} from '../ApiUsage';

const item: WidgetItem = { id: 'x', type: 'x' };
const HOUR_MS = 3600000;

describe('API billing mode widgets', () => {
    let previous: string | undefined;

    beforeEach(() => {
        previous = process.env.CCSTATUSLINE_BILLING;
        process.env.CCSTATUSLINE_BILLING = 'api';
    });

    afterEach(() => {
        if (previous === undefined) {
            delete process.env.CCSTATUSLINE_BILLING;
        } else {
            process.env.CCSTATUSLINE_BILLING = previous;
        }
    });

    describe('SessionUsageWidget', () => {
        const widget = new SessionUsageWidget();
        const costContext = (width: number): RenderContext => ({
            data: { model: { id: 'claude-opus-5-5' }, cost: { total_cost_usd: 4.33 } },
            terminalWidth: width
        });

        it('shows the session cost wide and compact', () => {
            expect(widget.render(item, costContext(200), DEFAULT_SETTINGS)).toBe('Session: $4.33');
            expect(widget.render(item, costContext(100), DEFAULT_SETTINGS)).toBe('S: $4.33');
        });

        it('renders nothing without a cost', () => {
            expect(widget.render(item, { data: {}, terminalWidth: 200 }, DEFAULT_SETTINGS)).toBeNull();
        });

        it('keeps the preview', () => {
            expect(widget.render(item, { isPreview: true }, DEFAULT_SETTINGS)).toContain('20%');
        });

        it('keeps the usage bar outside API mode', () => {
            delete process.env.CCSTATUSLINE_BILLING;
            const context: RenderContext = { ...costContext(200), usageData: { sessionUsage: 23 } };
            expect(widget.render(item, context, DEFAULT_SETTINGS)).toContain('23.0%');
        });
    });

    describe('WeeklyUsageWidget', () => {
        const widget = new WeeklyUsageWidget();
        const context = (width: number, spentUsd: number, budgetUsd: number | null): RenderContext => ({
            apiBilling: { spentUsd, budgetUsd, cycleEndMs: 0 },
            terminalWidth: width
        });

        it('shows a bar with $used/$budget when there is a budget', () => {
            expect(widget.render(item, context(200, 42.1, 100), DEFAULT_SETTINGS)).toBe('Month: [███████░░░░░░░░░] $42.10/$100');
            expect(widget.render(item, context(100, 42.1, 100), DEFAULT_SETTINGS)).toBe('Mo: [██░░] $42/$100');
        });

        it('caps the bar fill when spend exceeds the budget', () => {
            expect(widget.render(item, context(100, 250, 100), DEFAULT_SETTINGS)).toBe('Mo: [████] $250/$100');
        });

        it('shows the spend as text without a budget', () => {
            expect(widget.render(item, context(200, 42.1, null), DEFAULT_SETTINGS)).toBe('Month: $42.10');
            expect(widget.render(item, context(100, 42.1, null), DEFAULT_SETTINGS)).toBe('Mo: $42.10');
        });

        it('shows $0.00 when nothing was recorded yet', () => {
            expect(widget.render(item, context(200, 0, null), DEFAULT_SETTINGS)).toBe('Month: $0.00');
        });

        it('renders nothing without billing data', () => {
            expect(widget.render(item, { terminalWidth: 200 }, DEFAULT_SETTINGS)).toBeNull();
        });
    });

    describe('ResetTimerWidget', () => {
        const widget = new ResetTimerWidget();
        const context = (remainingMs: number): RenderContext => ({ apiBilling: { spentUsd: 0, budgetUsd: null, cycleEndMs: Date.now() + remainingMs } });

        it('shows days and hours left in the cycle', () => {
            expect(widget.render(item, context(27 * 24 * HOUR_MS + 6 * HOUR_MS + 60000), DEFAULT_SETTINGS)).toBe('27d 6h');
        });

        it('falls back to H:MM hr under 24 hours', () => {
            expect(widget.render(item, context(5 * HOUR_MS + 7 * 60000 + 30000), DEFAULT_SETTINGS)).toBe('5:07 hr');
        });

        it('renders nothing without billing data', () => {
            expect(widget.render(item, {}, DEFAULT_SETTINGS)).toBeNull();
        });
    });
});
