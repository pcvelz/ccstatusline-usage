import { z } from 'zod';

import { ColorLevelSchema } from './ColorLevel';
import { FlexModeSchema } from './FlexMode';
import { GlobalNumberFormatSchema } from './NumberFormat';
import { PowerlineConfigSchema } from './PowerlineConfig';
import { WidgetItemSchema } from './Widget';

// Current version - bump this when making breaking changes to the schema
export const CURRENT_VERSION = 4;

// Which side(s) of a widget the default padding is applied to
export const DefaultPaddingSideSchema = z.enum(['both', 'left', 'right']);
export type DefaultPaddingSide = z.infer<typeof DefaultPaddingSideSchema>;

export const InstallationMetadataSchema = z.discriminatedUnion('method', [
    z.object({
        method: z.literal('auto-update'),
        packageManager: z.enum(['npm', 'bun'])
    }),
    z.object({
        method: z.literal('pinned'),
        installedVersion: z.string().optional()
    }),
    z.object({
        method: z.literal('self-managed'),
        packageManager: z.enum(['npm', 'bun', 'unknown']).default('unknown')
    }),
    z.object({
        method: z.literal('unknown'),
        packageManager: z.enum(['npm', 'bun', 'unknown']).default('unknown')
    })
]);

// Off-hours configuration: a recurring daily window (local time) during which
// the user is not expected to use Claude. Used by Weekly Pace to avoid having
// the "expected %" drift upward while you sleep.
export const OffHoursConfigSchema = z.object({
    enabled: z.boolean().default(false),
    // Minutes since local midnight, 0-1439. If start === end, no off-period.
    // If end < start, the window wraps past midnight (e.g., 22:00 -> 07:00).
    startMinutes: z.number().int().min(0).max(1439).default(22 * 60),
    endMinutes: z.number().int().min(0).max(1439).default(7 * 60)
});
export type OffHoursConfig = z.infer<typeof OffHoursConfigSchema>;

// Single source of truth for off-hours defaults. Consumed by the schema's
// top-level `offHours.default(...)` AND by the TUI's "reset" action, so
// tweaking any default only needs to change here.
export const DEFAULT_OFF_HOURS: OffHoursConfig = OffHoursConfigSchema.parse({});

// Schema for v1 settings (before version field was added)
export const SettingsSchema_v1 = z.object({
    lines: z.array(z.array(WidgetItemSchema)).optional(),
    colorLevel: ColorLevelSchema.optional(),
    defaultSeparator: z.string().optional(),
    defaultPadding: z.string().optional(),
    inheritSeparatorColors: z.boolean().optional(),
    overrideBackgroundColor: z.string().optional(),
    overrideForegroundColor: z.string().optional(),
    globalBold: z.boolean().optional()
});

// Main settings schema with defaults
export const SettingsSchema = z.object({
    version: z.number().default(CURRENT_VERSION),
    lines: z.array(z.array(WidgetItemSchema))
        .min(1)
        .default([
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
        ]),
    flexMode: FlexModeSchema.default('full-minus-40'),
    compactThreshold: z.number().min(1).max(99).default(60),
    colorLevel: ColorLevelSchema.default(2),
    defaultSeparator: z.string().optional(),
    defaultPadding: z.string().optional(),
    defaultPaddingSide: DefaultPaddingSideSchema.default('both'),
    inheritSeparatorColors: z.boolean().default(false),
    overrideBackgroundColor: z.string().optional(),
    overrideForegroundColor: z.string().optional(),
    globalBold: z.boolean().default(false),
    numberFormat: GlobalNumberFormatSchema.optional(),
    gitCacheTtlSeconds: z.number().min(0).max(60).default(5),
    // How long a "no TTY" result is reused for the same session, in seconds.
    // Detected widths are re-probed each render so terminal resizes take effect.
    // NOTE: 0 disables the cache (always probe). This deliberately differs from
    // gitCacheTtlSeconds above, where 0 means "never expire".
    terminalWidthCacheTtlSeconds: z.number().min(0).max(300).default(5),
    customCommandCacheTtlSeconds: z.number().min(0).max(60).default(0),
    // Adaptive light mode: when more sessions than sessionThreshold rendered
    // recently, git/custom-command cache TTLs are multiplied by ttlMultiplier.
    // Off by default; set adaptiveLightMode.sessionThreshold to enable.
    adaptiveLightMode: z.object({
        sessionThreshold: z.number().min(1).optional(),
        ttlMultiplier: z.number().min(1).optional()
    }).optional(),
    minimalistMode: z.boolean().default(false),
    // Adds the decimal part to the Weekly widget, estimated from the fractional
    // five-hour session %. Off shows the integer the API reports.
    weeklyEstimate: z.boolean().default(true),
    // Decimal places shown on the Weekly widget (1 or 2). Truncated, never rounded.
    // Any other value falls back to 1 instead of invalidating the whole settings file.
    weeklyEstimateDecimals: z.union([z.literal(1), z.literal(2)]).catch(1),
    // API billing mode (CCSTATUSLINE_BILLING=api): the monthly budget the Weekly
    // widget's bar measures spend against. Overrides the plan tier's default.
    apiBilling: z.object({ monthlyBudgetUsd: z.number().positive().optional() }).optional(),
    powerline: PowerlineConfigSchema.default({
        enabled: false,
        separators: ['\uE0B0'],
        separatorInvertBackground: [false],
        startCaps: [],
        endCaps: [],
        theme: undefined,
        autoAlign: false,
        continueThemeAcrossLines: false
    }),
    offHours: OffHoursConfigSchema.default(DEFAULT_OFF_HOURS),
    // True when `lines` was saved as a deliberate customization. Marks it so a
    // later app default is never mistaken for an old default and cleaned up.
    // Only ever written alongside a non-default `lines`; absent from defaults.
    customLayout: z.boolean().optional(),
    updatemessage: z.object({
        message: z.string().nullable().optional(),
        remaining: z.number().nullable().optional()
    }).optional(),
    installation: InstallationMetadataSchema.optional()
});

// Inferred type from schema
export type Settings = z.infer<typeof SettingsSchema>;
export type InstallationMetadata = z.infer<typeof InstallationMetadataSchema>;
export type ResolvedInstallationMetadata
    = | Exclude<InstallationMetadata, { method: 'pinned' }>
        | (Extract<InstallationMetadata, { method: 'pinned' }> & { packageManager: 'npm' | 'bun' | 'unknown' });

// Export a default settings constant for reference
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});
