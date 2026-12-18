import * as fs from 'node:fs';

export interface SplashPortEntry {
    port: number;
    pid: number;
}

/**
 * Parse SPLASH_SWAP_PORT_FILE ("<PORT> <PID>") into numbers. Null when the
 * variable is unset, the file is missing or unreadable, or the contents do
 * not match - the one place the file format is decoded, shared by the
 * session gate and the metrics fetcher.
 */
export function readSplashPortFile(env: NodeJS.ProcessEnv = process.env): SplashPortEntry | null {
    if (!env.SPLASH_SWAP_PORT_FILE) {
        return null;
    }
    try {
        const match = /^(\d+)\s+(\d+)$/.exec(fs.readFileSync(env.SPLASH_SWAP_PORT_FILE, 'utf8').trim());
        const port = Number(match?.[1]);
        const pid = Number(match?.[2]);
        // NaN (no match) fails both comparisons.
        if (!(port >= 1 && pid >= 1)) {
            return null;
        }
        return { port, pid };
    } catch {
        return null;
    }
}

/**
 * Whether this session is served by a live local Splash front. Splash has no
 * prompt-cache TTL (its cache is evicted under memory pressure only), so
 * Anthropic's 5-minute countdown means nothing for it. True only on macOS,
 * when SPLASH_SWAP_PORT_FILE names a file holding "<PORT> <PID>",
 * ANTHROPIC_BASE_URL points at that loopback port and the pid is alive.
 */
export function isSplashSession(env: NodeJS.ProcessEnv = process.env): boolean {
    if (process.platform !== 'darwin') {
        return false;
    }
    const entry = readSplashPortFile(env);
    if (!entry) {
        return false;
    }
    try {
        const url = new URL(env.ANTHROPIC_BASE_URL?.trim() ?? '');
        if (url.port !== String(entry.port) || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
            return false;
        }
        process.kill(entry.pid, 0);
        return true;
    } catch (error) {
        // Any read or parse error means "not Splash". EPERM from the pid probe
        // means the process exists under another user, which counts as alive.
        const { code, syscall } = error as NodeJS.ErrnoException;
        return code === 'EPERM' && syscall === 'kill';
    }
}
