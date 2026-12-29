import {
    describe,
    expect,
    it
} from 'vitest';

import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import {
    LEGACY_DEFAULT_LAYOUTS,
    deepEqual,
    isLegacyDefaultLayout,
    stripLegacyDefaultLayout
} from '../legacy-default-layouts';

// Upstream ccstatusline's first default, which shares this config path and must
// never be cleaned from a user who kept it deliberately
const UPSTREAM_DEFAULT_LAYOUT: WidgetItem[][] = [
    [
        { id: '1', type: 'model', color: 'cyan' },
        { id: '2', type: 'separator' },
        { id: '3', type: 'context-length', color: 'brightBlack' },
        { id: '4', type: 'separator' },
        { id: '5', type: 'git-branch', color: 'magenta' },
        { id: '6', type: 'separator' },
        { id: '7', type: 'git-changes', color: 'yellow' }
    ]
];

describe('legacy default layouts', () => {
    it('ends with the current default', () => {
        expect(LEGACY_DEFAULT_LAYOUTS.at(-1)).toEqual(DEFAULT_SETTINGS.lines);
        expect(isLegacyDefaultLayout(DEFAULT_SETTINGS.lines)).toBe(true);
    });

    it('cleans every listed layout', () => {
        for (const layout of LEGACY_DEFAULT_LAYOUTS) {
            const data = { version: 3, lines: layout, colorLevel: 1 };
            const cleaned = stripLegacyDefaultLayout(data);
            expect(cleaned).not.toBeNull();
            expect(cleaned).toEqual({ version: 3, colorLevel: 1 });
            expect(cleaned !== null && 'lines' in cleaned).toBe(false);
        }
    });

    it('does not clean upstream ccstatusline\'s default layout', () => {
        expect(isLegacyDefaultLayout(UPSTREAM_DEFAULT_LAYOUT)).toBe(false);
        expect(stripLegacyDefaultLayout({ version: 3, lines: UPSTREAM_DEFAULT_LAYOUT })).toBeNull();
    });

    it('ignores object key order but is strict on everything else', () => {
        const layout = LEGACY_DEFAULT_LAYOUTS[0] ?? [];
        const reorderedItem = layout[0]?.map(item => (item.id === 'model'
            ? { type: 'model', color: 'magenta', id: 'model' }
            : item));
        const reorderedTop = {
            version: 3,
            colorLevel: 1,
            lines: layout.map(line => line.map(item => ({ ...item })))
        };

        expect(stripLegacyDefaultLayout(reorderedTop)).not.toBeNull();
        expect(isLegacyDefaultLayout(layout.map(line => line.map((item) => {
            const { id, ...rest } = item;
            return { ...rest, id };
        })))).toBe(true);
        expect(reorderedItem && isLegacyDefaultLayout([
            reorderedItem,
            ...(layout.slice(1))
        ])).toBe(true);
    });

    it.each([
        ['a changed color', (layout: WidgetItem[][]) => layout.map(line => line.map(item => (
            item.id === 'model' ? { ...item, color: 'red' } : item
        )))],
        ['a removed widget', (layout: WidgetItem[][]) => layout.map(line => line.filter(item => item.id !== 'battery'))],
        ['a reordered widget', (layout: WidgetItem[][]) => layout.map(line => [...line].reverse())],
        ['an extra widget', (layout: WidgetItem[][]) => [
            [...(layout[0] ?? []), { id: 'extra', type: 'model' }],
            ...(layout.slice(1))
        ]],
        ['an extra top-level key on a widget', (layout: WidgetItem[][]) => layout.map(line => line.map(item => (
            item.id === 'model' ? { ...item, bold: true } : item
        )))],
        ['a changed metadata value', (layout: WidgetItem[][]) => layout.map(line => line.map(item => (
            item.id === 'weekly-pace'
                ? { ...item, metadata: { display: 'bar' } }
                : item
        )))]
    ])('does not clean a listed layout with %s', (_name, mutate) => {
        const layout = LEGACY_DEFAULT_LAYOUTS.at(-2) ?? [];
        const mutated = mutate(layout);
        expect(isLegacyDefaultLayout(mutated)).toBe(false);
        expect(stripLegacyDefaultLayout({ version: 4, lines: mutated })).toBeNull();
    });

    it('never cleans a layout stamped customLayout: true', () => {
        const layout = LEGACY_DEFAULT_LAYOUTS[0] ?? [];
        expect(stripLegacyDefaultLayout({ version: 4, lines: layout, customLayout: true })).toBeNull();
    });

    it('returns null when lines is missing or not a listed layout', () => {
        expect(stripLegacyDefaultLayout({ version: 4 })).toBeNull();
        expect(stripLegacyDefaultLayout({ version: 4, lines: [[{ id: 'x', type: 'model' }]] })).toBeNull();
    });

    it('deepEqual is strict on types and array lengths', () => {
        expect(deepEqual(1, '1')).toBe(false);
        expect(deepEqual(null, {})).toBe(false);
        expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
        expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
        expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    });
});
