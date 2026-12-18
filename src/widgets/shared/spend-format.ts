import type { RenderContext } from '../../types/RenderContext';
import type { Settings } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import type { ApiBillingInfo } from '../../utils/billing-cycle';
import {
    formatCost,
    resolveNumberFormat
} from '../../utils/number-format';

import { formatRawOrLabeledValue } from './raw-or-labeled';
import {
    getBarWidth,
    getDisplaySize
} from './usage-display';

// The money displays of API billing mode switch to their short label at the
// same width as the usage bars' `Session:`/`S:` label, so they change together.
function isCompact(context: RenderContext): boolean {
    return getDisplaySize(context) === 'mobile';
}

export function formatSpendValue(
    item: WidgetItem,
    context: RenderContext,
    settings: Settings,
    label: string,
    shortLabel: string,
    amount: number
): string {
    const value = formatCost(amount, resolveNumberFormat('cost', item, settings));
    return formatRawOrLabeledValue(item, `${isCompact(context) ? shortLabel : label}: `, value);
}

function makeBar(percent: number, width: number): string {
    const filled = Math.max(0, Math.min(width, Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)));
    return `[${'█'.repeat(filled)}${'░'.repeat(width - filled)}]`;
}

function wholeOrCents(amount: number): string {
    return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

/** `Month: [███░░] $42.10/$100` with a budget (compact `Mo: [██░░] $42/$100`), `Month: $42.10` without. */
export function formatMonthSpend(item: WidgetItem, context: RenderContext, settings: Settings, billing: ApiBillingInfo): string {
    if (billing.budgetUsd === null) {
        return formatSpendValue(item, context, settings, 'Month', 'Mo', billing.spentUsd);
    }

    const compact = isCompact(context);
    const bar = makeBar((billing.spentUsd / billing.budgetUsd) * 100, getBarWidth(getDisplaySize(context)));
    const used = compact ? `$${Math.round(billing.spentUsd)}` : formatCost(billing.spentUsd, resolveNumberFormat('cost', item, settings));
    return `${compact ? 'Mo' : 'Month'}: ${bar} ${used}/${wholeOrCents(billing.budgetUsd)}`;
}

/** Time left in the cycle: `27d 6h`, or the Reset Timer's `H:MM hr` under 24 hours. */
export function formatCycleRemaining(remainingMs: number): string {
    const ms = Math.max(0, remainingMs);
    const hours = Math.floor(ms / 3600000);
    if (hours >= 24) {
        return `${Math.floor(hours / 24)}d ${hours % 24}h`;
    }

    const minutes = Math.floor((ms % 3600000) / 60000);
    return `${hours}:${minutes.toString().padStart(2, '0')} hr`;
}
