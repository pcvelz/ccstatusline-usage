import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { isLlamaSwapBackend } from '../llama-swap';
import {
    computeSplashRate,
    parseSplashMetrics
} from '../splash-metrics';

// A metrics body in the exact shape the live front serves: TYPE/HELP lines,
// the four weighted decode counters, and the request lifecycle counters.
const metricsBody = (overrides: Record<string, string | number> = {}): string => {
    const lines: Record<string, string | number> = {
        splash_requests_submitted_total: 10,
        splash_requests_completed_total: 8,
        splash_requests_cancelled_total: 0,
        splash_requests_timed_out_total: 0,
        splash_requests_failed_total: 0,
        splash_scheduler_decode_b1_total: 100,
        splash_scheduler_decode_b2_total: 10,
        splash_scheduler_decode_b3_total: 1,
        splash_scheduler_decode_b4_total: 0,
        ...overrides
    };
    return [
        '# HELP splash_scheduler_decode_b1_total Splash runtime metrics.',
        '# TYPE splash_scheduler_decode_b1_total counter',
        ...Object.entries(lines).map(([name, value]) => `${name} ${value}`),
        ''
    ].join('\n');
};

describe('parseSplashMetrics', () => {
    it('weights each decode counter by its batch index (sum n*decode_bn)', () => {
        const sample = parseSplashMetrics(metricsBody(), 1_000);
        // 1*100 + 2*10 + 3*1 + 4*0 = 123; base body has 10 submitted,
        // 8 completed, so 2 requests are in flight.
        expect(sample).toEqual({ tokens: 123, inFlight: true, at: 1_000 });
    });

    it('computes inFlight from submitted minus the terminal outcomes', () => {
        expect(parseSplashMetrics(metricsBody({ splash_requests_completed_total: 5 }), 1)?.inFlight).toBe(true);
        expect(parseSplashMetrics(metricsBody({ splash_requests_completed_total: 10 }), 1)?.inFlight).toBe(false);
        expect(parseSplashMetrics(metricsBody({ splash_requests_completed_total: 7, splash_requests_cancelled_total: 1 }), 1)?.inFlight).toBe(true);
        expect(parseSplashMetrics(metricsBody({ splash_requests_completed_total: 10, splash_requests_failed_total: 1 }), 1)?.inFlight).toBe(false);
    });

    it('treats missing request counters as not in flight', () => {
        const text = 'splash_scheduler_decode_b1_total 7\n';
        expect(parseSplashMetrics(text, 1)).toEqual({ tokens: 7, inFlight: false, at: 1 });
    });

    it('treats an individual missing decode counter as 0', () => {
        const text = 'splash_scheduler_decode_b1_total 5\nsplash_scheduler_decode_b3_total 2\n';
        // 1*5 + 3*2 = 11
        expect(parseSplashMetrics(text, 1)?.tokens).toBe(11);
    });

    it('returns null when no decode counter line is present', () => {
        expect(parseSplashMetrics('# TYPE splash_ready gauge\nsplash_ready 1\n', 1)).toBeNull();
        expect(parseSplashMetrics('', 1)).toBeNull();
    });

    it('ignores malformed values and non-matching names', () => {
        const text = [
            'splash_scheduler_decode_b1_total abc',
            'splash_scheduler_decode_b22_total 9',
            'splash_scheduler_decode_b1_total 3'
        ].join('\n');
        // Only the well-formed b1 line counts; b22 is not a decode counter.
        expect(parseSplashMetrics(text, 1)?.tokens).toBe(3);
    });
});

describe('computeSplashRate', () => {
    const sample = (tokens: number, at: number, inFlight = false) => ({ tokens, inFlight, at });

    it('reports unknown on the first sample while a request is in flight', () => {
        const r = computeSplashRate(undefined, sample(50, 1_000, true));
        expect(r.word).toBe('UNKNOWN');
        expect(r.tokensPerSecond).toBeNull();
    });

    it('reports idle on the first quiet sample', () => {
        expect(computeSplashRate(undefined, sample(50, 1_000)).word).toBe('IDLE');
    });

    it('measures a moving counter over the elapsed span', () => {
        const r = computeSplashRate(sample(100, 1_000), sample(140, 3_000));
        expect(r.word).toBe('DECODE');
        expect(r.tokensPerSecond).toBeCloseTo(20);
    });

    it('clamps the span to at least one second', () => {
        // Same-second re-render: 40 tokens over 200ms must read as 40 t/s,
        // never 200 t/s and never a division by zero.
        const r = computeSplashRate(sample(100, 1_000), sample(140, 1_200));
        expect(r.tokensPerSecond).toBeCloseTo(40);
    });

    it('re-baselines and reports unknown when the counter went backwards', () => {
        const r = computeSplashRate(sample(500, 1_000), sample(10, 2_000));
        expect(r.word).toBe('UNKNOWN');
        expect(r.tokensPerSecond).toBeNull();
    });

    it('reports flat when flat with a request in flight, idle when flat and quiet', () => {
        expect(computeSplashRate(sample(100, 1_000), sample(100, 2_000, true)).word).toBe('FLAT');
        expect(computeSplashRate(sample(100, 1_000), sample(100, 2_000)).word).toBe('IDLE');
    });
});

describe('isLlamaSwapBackend gate extension', () => {
    let tmpDir: string;
    let portFile: string;
    let originalPlatform: PropertyDescriptor | undefined;
    let savedEnv: Record<string, string | undefined>;

    const setPlatform = (value: NodeJS.Platform): void => {
        Object.defineProperty(process, 'platform', { value });
    };

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstatusline-splash-gate-'));
        portFile = path.join(tmpDir, 'swap-port');
        originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
        savedEnv = {
            LLAMA_SWAP_URL: process.env.LLAMA_SWAP_URL,
            SPLASH_SWAP_PORT_FILE: process.env.SPLASH_SWAP_PORT_FILE,
            ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL
        };
        delete process.env.LLAMA_SWAP_URL;
        setPlatform('darwin');
    });

    // Platform first, so a failure in the rest of the cleanup cannot leak darwin into other files.
    afterEach(() => {
        if (originalPlatform) {
            Object.defineProperty(process, 'platform', originalPlatform);
        }
        for (const [key, value] of Object.entries(savedEnv)) {
            if (value === undefined)
                Reflect.deleteProperty(process.env, key);
            else
                process.env[key] = value;
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('gates in when a live Splash front serves the session', () => {
        fs.writeFileSync(portFile, `18170 ${process.pid}\n`, 'utf8');
        process.env.SPLASH_SWAP_PORT_FILE = portFile;
        process.env.ANTHROPIC_BASE_URL = 'http://localhost:18170';
        expect(isLlamaSwapBackend({})).toBe(true);
    });

    it('does not gate in when the Splash port file names a dead pid', () => {
        fs.writeFileSync(portFile, '18170 2147483646\n', 'utf8');
        process.env.SPLASH_SWAP_PORT_FILE = portFile;
        process.env.ANTHROPIC_BASE_URL = 'http://localhost:18170';
        expect(isLlamaSwapBackend({})).toBe(false);
    });

    it('does not gate in on a non-darwin platform even with a live port file', () => {
        fs.writeFileSync(portFile, `18170 ${process.pid}\n`, 'utf8');
        process.env.SPLASH_SWAP_PORT_FILE = portFile;
        process.env.ANTHROPIC_BASE_URL = 'http://localhost:18170';
        setPlatform('linux');
        expect(isLlamaSwapBackend({})).toBe(false);
    });

    it('still gates in on the llama-swap tier ports and LLAMA_SWAP_URL', () => {
        delete process.env.SPLASH_SWAP_PORT_FILE;
        process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:8002';
        expect(isLlamaSwapBackend({})).toBe(true);
        process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9999';
        expect(isLlamaSwapBackend({})).toBe(false);
        process.env.LLAMA_SWAP_URL = 'http://127.0.0.1:8001';
        expect(isLlamaSwapBackend({})).toBe(true);
    });
});
