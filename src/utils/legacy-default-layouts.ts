import type { WidgetItem } from '../types/Widget';

// Every distinct default `lines` this fork shipped, frozen as literals, from
// e37a84b (2026-01-27, the first fork default) through 5e1344d (today's default).
// Upstream ccstatusline's two earlier defaults (9e36ce7, ddde999:
// model/context-length/git-branch/git-changes) are excluded on purpose: upstream
// shares this config path, and a user coming from it may have kept that layout
// deliberately. This list never needs new entries: since the layout-free write
// design, new versions no longer write default layouts to the user's file, so no
// future default can land frozen in one.
export const LEGACY_DEFAULT_LAYOUTS: WidgetItem[][][] = [
    // e37a84b 2026-01-27 pkg=2.0.41
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' }
        ],
        []
    ],
    // 7ab45f5 2026-02-18 pkg=2.1.3
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'ansi256:124' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' }
        ],
        []
    ],
    // 655a5a8 2026-02-24 pkg=2.1.7
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'ansi256:124' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' }
        ],
        []
    ],
    // e5a03b2 2026-03-14 pkg=2.1.16
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'cyan' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' }
        ],
        []
    ],
    // 876145c 2026-03-18 pkg=2.3.2
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'cyan' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-off-peak', type: 'separator' },
            { id: 'off-peak', type: 'off-peak', color: 'green' }
        ],
        []
    ],
    // c10e9ce 2026-03-30 pkg=2.3.7
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-weekly-pace', type: 'separator' },
            { id: 'weekly-pace', type: 'weekly-pace', color: 'brightBlue', metadata: { display: 'pendulum' } },
            { id: 'sep-off-peak', type: 'separator' },
            { id: 'off-peak', type: 'off-peak', color: 'green' }
        ],
        []
    ],
    // 993e07a 2026-07-02 pkg=2.4.8
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-weekly-pace', type: 'separator' },
            { id: 'weekly-pace', type: 'weekly-pace', color: 'brightBlue', metadata: { display: 'pendulum' } },
            { id: 'sep-fable', type: 'separator' },
            { id: 'weekly-fable-usage', type: 'weekly-fable-usage', color: 'magenta', metadata: { display: 'progress-mini' } }
        ],
        []
    ],
    // 18afe8d 2026-09-10 pkg=2.4.14
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' },
            { id: 'sep-chatref', type: 'separator' },
            { id: 'chat-ref', type: 'agent-address', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-weekly-pace', type: 'separator' },
            { id: 'weekly-pace', type: 'weekly-pace', color: 'brightBlue', metadata: { display: 'pendulum' } },
            { id: 'sep-fable', type: 'separator' },
            { id: 'weekly-fable-usage', type: 'weekly-fable-usage', color: 'magenta', metadata: { display: 'progress-mini' } }
        ],
        []
    ],
    // 24f29d5 2026-09-16 pkg=2.4.17
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' },
            { id: 'sep-chatref', type: 'separator' },
            { id: 'chat-ref', type: 'agent-address', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-weekly-pace', type: 'separator' },
            { id: 'weekly-pace', type: 'weekly-pace', color: 'brightBlue', metadata: { display: 'pendulum' } },
            { id: 'sep-fable', type: 'separator' },
            { id: 'weekly-fable-usage', type: 'weekly-fable-usage', color: 'magenta', metadata: { display: 'progress-mini' } },
            { id: 'sep-slot1', type: 'separator' },
            { id: 'slot-status', type: 'slot-status', color: 'green' },
            { id: 'sep-slot2', type: 'separator' },
            { id: 'slot-throughput', type: 'slot-throughput', color: 'cyan' }
        ],
        []
    ],
    // 5e1344d 2026-09-25 pkg=2.5.0 (today's default)
    [
        [
            { id: 'session-usage', type: 'session-usage', color: 'brightBlue' },
            { id: 'sep1', type: 'separator' },
            { id: 'weekly-usage', type: 'weekly-usage', color: 'brightBlue' },
            { id: 'sep-fable', type: 'separator' },
            { id: 'weekly-fable-usage', type: 'weekly-fable-usage', color: 'magenta', metadata: { display: 'progress-mini' } },
            { id: 'sep2', type: 'separator' },
            { id: 'reset-timer', type: 'reset-timer', color: 'brightBlue' },
            { id: 'sep-battery', type: 'separator' },
            { id: 'battery', type: 'battery', color: 'yellow' },
            { id: 'sep3', type: 'separator' },
            { id: 'model', type: 'model', color: 'magenta' },
            { id: 'sep4', type: 'separator' },
            { id: 'session-id', type: 'claude-session-id', color: 'cyan' },
            { id: 'sep-chatref', type: 'separator' },
            { id: 'chat-ref', type: 'agent-address', color: 'cyan' }
        ],
        [
            { id: 'context-bar', type: 'context-bar', color: 'blue' },
            { id: 'sep-weekly-pace', type: 'separator' },
            { id: 'weekly-pace', type: 'weekly-pace', color: 'brightBlue', metadata: { display: 'pendulum' } },
            { id: 'sep-cache', type: 'separator' },
            { id: 'cache-timer', type: 'cache-timer', color: 'cyan' },
            { id: 'sep-slot1', type: 'separator' },
            { id: 'slot-status', type: 'slot-status', color: 'green' },
            { id: 'sep-slot2', type: 'separator' },
            { id: 'slot-throughput', type: 'slot-throughput', color: 'cyan' }
        ],
        []
    ]
];

// Object key order is ignored (a JSON round trip may reorder keys); everything
// else is strict: array order, item order, ids, types, colors, metadata values,
// lengths, and extra or missing keys.
export function deepEqual(a: unknown, b: unknown): boolean {
    if (a === b) {
        return true;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a)
            && Array.isArray(b)
            && a.length === b.length
            && a.every((item, index) => deepEqual(item, b[index]));
    }
    if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
        const aKeys = Object.keys(a).sort();
        const bKeys = Object.keys(b).sort();
        return aKeys.length === bKeys.length
            && aKeys.every((key, index) => (
                key === bKeys[index]
                && deepEqual(
                    (a as Record<string, unknown>)[key],
                    (b as Record<string, unknown>)[key]
                )
            ));
    }
    return false;
}

export function isLegacyDefaultLayout(lines: unknown): boolean {
    return LEGACY_DEFAULT_LAYOUTS.some(layout => deepEqual(lines, layout));
}

// A one-time cleanup for files written by older versions, which copied the
// full default settings (including the default layout) into the user's file on
// first run. When the raw, already migrated data still holds a frozen default
// layout and is not stamped as deliberately customized, the layout is dropped
// so the file follows the built-in default again. Returns null when nothing is
// cleaned: customLayout: true marks a layout saved on purpose and is never
// touched, and anything that merely resembles a default (changed color, removed,
// reordered or extra widget) is left alone.
export function stripLegacyDefaultLayout(data: Record<string, unknown>): Record<string, unknown> | null {
    if (data.customLayout === true || !isLegacyDefaultLayout(data.lines)) {
        return null;
    }

    const cleaned = { ...data };
    delete cleaned.lines;
    return cleaned;
}
