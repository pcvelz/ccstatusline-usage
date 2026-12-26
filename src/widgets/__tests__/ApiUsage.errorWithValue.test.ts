/**
 * A usage widget shows its own value when the fields it needs are present,
 * even when the same response carries an error for another window. The error
 * text only stands in for a missing value.
 */

import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { RenderContext } from '../../types/RenderContext';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import {
    ResetTimerWidget,
    SessionUsageWidget
} from '../ApiUsage';

const BASE_ITEM: WidgetItem = { id: 'test', type: 'test' };
const SETTINGS = { ...DEFAULT_SETTINGS, weeklyEstimate: false };

function makeContext(usageData: RenderContext['usageData']): RenderContext {
    return {
        usageData,
        terminalWidth: 200,
        isPreview: false,
        data: { model: { id: 'claude-sonnet-4-6' } }
    };
}

describe('ApiUsage widgets with an error alongside a valid value', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('Session shows its value instead of the error', () => {
        const widget = new SessionUsageWidget();
        const withError = widget.render(BASE_ITEM, makeContext({ sessionUsage: 42, error: 'rate-limited' }), SETTINGS);
        const withoutError = widget.render(BASE_ITEM, makeContext({ sessionUsage: 42 }), SETTINGS);

        expect(withError).not.toBeNull();
        expect(withError).toContain('42');
        expect(withError).not.toContain('Rate limited');
        expect(withError).toBe(withoutError);
    });

    it('Session shows the error when the session value is missing', () => {
        const widget = new SessionUsageWidget();
        expect(widget.render(BASE_ITEM, makeContext({ error: 'rate-limited' }), SETTINGS)).toBe('[Rate limited]');
    });

    it('Reset shows the session timer instead of the error', () => {
        const widget = new ResetTimerWidget();
        const usageData: RenderContext['usageData'] = { sessionUsage: 42, sessionResetAt: '2030-01-01T02:30:00.000Z', error: 'rate-limited' };

        expect(widget.render(BASE_ITEM, makeContext(usageData), SETTINGS)).toBe('2:30 hr');
    });

    it('Reset shows the error when the session reset time is missing', () => {
        const widget = new ResetTimerWidget();
        expect(widget.render(BASE_ITEM, makeContext({ sessionUsage: 42, error: 'rate-limited' }), SETTINGS)).toBe('[Rate limited]');
    });
});
