// Splash front /metrics. The front is one engine for the whole box, so this
// is a box-wide readout. Tokens = sum(n * splash_scheduler_decode_bN_total)
// (a speculative batch emits up to n tokens per sequence); the rate is the
// diff between two renders.

import type { SlotWord } from './llama-swap-types';
import { readSplashPortFile } from './splash';

/** One /metrics reading, persisted between renders as the diff baseline. */
export interface SplashMetricsSample {
    tokens: number;
    /** Submitted minus every terminal outcome is above 0; false when any of
     *  those counters is absent. */
    inFlight: boolean;
    at: number;
}

export interface SplashRate {
    word: SlotWord;
    tokensPerSecond: number | null;
}

const FETCH_TIMEOUT_MS = 1200;
const DECODE_COUNTER_RE = /^splash_scheduler_decode_b([1-4])_total\s+(\S+)\s*$/gm;
const TERMINAL_OUTCOMES = ['completed', 'cancelled', 'timed_out', 'failed'];

function requestCounter(text: string, outcome: string): number | null {
    const value = Number(new RegExp(`^splash_requests_${outcome}_total\\s+(\\S+)\\s*$`, 'm').exec(text)?.[1]);
    return Number.isFinite(value) ? value : null;
}

/** Null when the body has no decode counter at all (unreadable, never a
 *  fabricated zero); a missing individual decode counter counts as 0. */
export function parseSplashMetrics(text: string, now: number): SplashMetricsSample | null {
    let tokens = 0;
    let seen = false;
    for (const [, n, raw] of text.matchAll(DECODE_COUNTER_RE)) {
        const value = Number(raw);
        if (Number.isFinite(value)) {
            tokens += Number(n) * value;
            seen = true;
        }
    }
    if (!seen)
        return null;

    const submitted = requestCounter(text, 'submitted');
    const ended = TERMINAL_OUTCOMES.map(outcome => requestCounter(text, outcome));
    const inFlight = submitted !== null && !ended.includes(null)
        && submitted - ended.reduce<number>((sum, v) => sum + (v ?? 0), 0) > 0;
    return { tokens, inFlight, at: now };
}

/**
 * Diff against the previous render. A rising counter is DECODE, its rate
 * taken over a span of at least 1s; a flat one is FLAT while requests are in
 * flight and IDLE when quiet. A first sample with a request in flight, or a
 * counter that went backwards (engine restart), is UNKNOWN.
 */
export function computeSplashRate(prev: SplashMetricsSample | undefined, cur: SplashMetricsSample): SplashRate {
    if (!prev)
        return { word: cur.inFlight ? 'UNKNOWN' : 'IDLE', tokensPerSecond: null };
    const delta = cur.tokens - prev.tokens;
    if (delta < 0)
        return { word: 'UNKNOWN', tokensPerSecond: null };
    if (delta > 0)
        return { word: 'DECODE', tokensPerSecond: delta / Math.max((cur.at - prev.at) / 1000, 1) };
    return { word: cur.inFlight ? 'FLAT' : 'IDLE', tokensPerSecond: null };
}

/** The front's /metrics text, or null on any failure. */
export async function fetchSplashMetricsText(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
    const entry = readSplashPortFile(env);
    if (!entry)
        return null;
    try {
        const res = await fetch(`http://127.0.0.1:${entry.port}/metrics`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        return res.ok ? await res.text() : null;
    } catch {
        return null;
    }
}
