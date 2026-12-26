import { execFileSync } from 'node:child_process';
import {
    createHash,
    randomBytes
} from 'node:crypto';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as os from 'node:os';
import * as path from 'node:path';
import { z } from 'zod';

import type { AccountEmailResult } from '../types/AccountEmail';

import { withCacheLock } from './cache-lock';
import { getClaudeConfigDir } from './claude-settings';
import { isExcludedFromProxy } from './no-proxy';
import {
    createProxyAgent,
    type ClosableProxyAgent
} from './proxy-agent';
import type {
    UsageData,
    UsageDataField,
    UsageError
} from './usage-types';
import {
    UsageErrorSchema,
    WEEKLY_MODEL_USAGE_BUCKETS,
    setUsageField
} from './usage-types';

// Cache configuration
const CACHE_DIR = path.join(os.homedir(), '.cache', 'ccstatusline');
// Use the effective directory for file identity, independently of the raw
// environment value Claude Code uses to name Keychain services. Shared legacy
// files are left untouched: their cache/lock cannot be assigned to a profile.
function getUsageFilePath(suffix: 'json' | 'lock' | 'credentials.lock' | 'sampler'): string {
    const configDir = path.resolve(getClaudeConfigDir());
    const configHash = createHash('sha256').update(configDir).digest('hex').slice(0, 16);
    return path.join(CACHE_DIR, `usage-${configHash}.${suffix}`);
}
const CACHE_MAX_AGE = 180; // seconds
const LOCK_MAX_AGE = 30;   // rate limit: only try API once per 30 seconds
const DEFAULT_RATE_LIMIT_BACKOFF = 300; // seconds
// Consecutive 429s double the backoff from DEFAULT_RATE_LIMIT_BACKOFF up to this cap;
// a longer Retry-After from the server is still honoured.
const MAX_RATE_LIMIT_BACKOFF = 900; // seconds
// The sampler writes a heartbeat on every tick, so a render can trust it while the
// heartbeat is this recent: just over two 120 s ticks.
const SAMPLER_HEARTBEAT_FRESH_MS = 300_000;
// How old a cache of a login the keychain could not confirm may be and still be served
const UNVERIFIED_LOGIN_CACHE_MAX_AGE = 3600; // seconds
// Upper bound on how far ahead a lock may block fetching. The longest
// legitimate lock is a 429 Retry-After, which servers keep far below a day.
// The JSON lock stores an absolute deadline, so unlike the legacy mtime lock
// it cannot age out on its own: one bogus timestamp (a mocked clock, a system
// clock jump) otherwise wedges usage fetching permanently, with every widget
// stuck on [Timeout] and no code path able to recover.
const MAX_LOCK_HORIZON = 24 * 60 * 60; // seconds
const MACOS_USAGE_CREDENTIALS_SERVICE = 'Claude Code-credentials';
const MACOS_SECURITY_DUMP_MAX_BUFFER = 8 * 1024 * 1024;
// Keychain reads normally take milliseconds. A `security` call blocked on an
// unlock prompt must not hold the status line until someone answers it.
const MACOS_SECURITY_TIMEOUT_MS = 5000;

export interface FetchUsageDataOptions { requiredFields?: readonly UsageDataField[] }

// The access token is what the API is called with; the refresh token is kept
// alongside it only to fingerprint the account (see getUsageCacheIdentity).
interface UsageCredentials {
    accessToken: string;
    refreshToken?: string;
}

interface UsageCacheIdentity {
    preferredHash: string;
    accessTokenHash: string;
}

const EXTRA_USAGE_DETAIL_FIELDS = new Set<UsageDataField>([
    'extraUsageLimit',
    'extraUsageUsed',
    'extraUsageUtilization'
]);

// Once the API has reported the core usage state, a missing per-model window
// is conclusive: legacy accounts and plans without a given model never report
// that model's limit, so refetching cannot produce it. Derived from
// WEEKLY_MODEL_USAGE_BUCKETS rather than hand-listed, so a bucket added later
// cannot be left out and leave a required field permanently unsatisfiable
// (which holds the in-flight lock and turns every other render into
// [Timeout]).
const WEEKLY_MODEL_USAGE_FIELDS = new Set<UsageDataField>(
    WEEKLY_MODEL_USAGE_BUCKETS.flatMap(bucket => [bucket.usageField, bucket.resetField])
);

// Maps each window reset field to the utilization field parsed from the same
// API bucket. A null bucket (Enterprise accounts have no rate-limit windows,
// #343) parses to utilization 0 with no resets_at, so once the utilization is
// cached the missing timestamp is conclusive and refetching cannot produce it.
// The per-model entries are derived from WEEKLY_MODEL_USAGE_BUCKETS (see
// usage-types.ts) instead of hand-listed, so this can't drift from the schemas
// below when a model bucket is added or renamed.
const WINDOW_RESET_FIELD_SENTINELS: Partial<Record<UsageDataField, UsageDataField>> = {
    sessionResetAt: 'sessionUsage',
    weeklyResetAt: 'weeklyUsage',
    ...Object.fromEntries(WEEKLY_MODEL_USAGE_BUCKETS.map(bucket => [bucket.resetField, bucket.usageField]))
};

const UsageCredentialsSchema = z.object({
    claudeAiOauth: z.object({
        accessToken: z.string().nullable().optional(),
        refreshToken: z.string().nullable().optional()
    }).optional()
});
const UsageLockErrorSchema = z.enum(['timeout', 'rate-limited', 'parse-error']);
const UsageLockSchema = z.object({
    blockedUntil: z.number(),
    error: UsageLockErrorSchema.optional(),
    // Consecutive 429s; absent in lock files written before the backoff grew
    consecutiveRateLimits: z.number().int().nonnegative().optional()
});
const SamplerHeartbeatSchema = z.object({ atMs: z.number() });

// The per-model fields (weeklySonnetUsage, weeklyOpusUsage, ...) are declared
// by hand here and in UsageApiResponseSchema below because Zod object shapes
// need statically-known keys to keep field-level type inference for the
// parse* functions further down. usage-fetch.test.ts's schema-parity test
// asserts both schemas cover every WEEKLY_MODEL_USAGE_BUCKETS entry, so a
// bucket added to one but not the other fails a test instead of silently
// dropping data after a cache round-trip.
const CachedUsageDataSchema = z.object({
    sessionUsage: z.number().nullable().optional(),
    sessionResetAt: z.string().nullable().optional(),
    weeklyUsage: z.number().nullable().optional(),
    weeklyResetAt: z.string().nullable().optional(),
    weeklySonnetUsage: z.number().nullable().optional(),
    weeklySonnetResetAt: z.string().nullable().optional(),
    weeklyOpusUsage: z.number().nullable().optional(),
    weeklyOpusResetAt: z.string().nullable().optional(),
    weeklyFableUsage: z.number().nullable().optional(),
    weeklyFableResetAt: z.string().nullable().optional(),
    extraUsageEnabled: z.boolean().nullable().optional(),
    extraUsageLimit: z.number().nullable().optional(),
    extraUsageUsed: z.number().nullable().optional(),
    extraUsageUtilization: z.number().nullable().optional(),
    extraUsageCurrency: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
    provider: z.enum(['anthropic', 'opencode']).nullable().optional()
});

const CachedTokenHashSchema = z.object({ tokenHash: z.string().optional() });

const UsageApiBucketSchema = z.looseObject({
    utilization: z.number().nullable().optional(),
    resets_at: z.string().nullable().optional()
}).nullable().optional();

type UsageApiBucket = z.infer<typeof UsageApiBucketSchema>;

// Newer accounts migrated off the flat five_hour/seven_day buckets report the
// same windows inside a limits[] array instead (#503). Per-model weekly usage
// is reported there as weekly_scoped entries identified by
// scope.model.display_name. Only the fields this module reads are declared;
// loose-object passes everything else through without failing validation.
const UsageApiLimitSchema = z.looseObject({
    kind: z.string().nullable().optional(),
    percent: z.number().nullable().optional(),
    resets_at: z.string().nullable().optional(),
    scope: z.looseObject({ model: z.looseObject({ display_name: z.string().nullable().optional() }).nullable().optional() }).nullable().catch(null).optional()
});

type UsageApiLimit = z.infer<typeof UsageApiLimitSchema>;

// See the comment on CachedUsageDataSchema above re: why the legacy per-model
// keys are hand-declared rather than generated from WEEKLY_MODEL_USAGE_BUCKETS.
const UsageApiResponseSchema = z.looseObject({
    five_hour: UsageApiBucketSchema,
    seven_day: UsageApiBucketSchema,
    seven_day_sonnet: UsageApiBucketSchema,
    seven_day_opus: UsageApiBucketSchema,
    limits: z.array(UsageApiLimitSchema).nullable().optional(),
    extra_usage: z.looseObject({
        is_enabled: z.boolean().nullable().optional(),
        monthly_limit: z.number().nullable().optional(),
        used_credits: z.number().nullable().optional(),
        utilization: z.number().nullable().optional(),
        currency: z.string().nullable().optional()
    }).nullable().optional()
});

// Exposed only so usage-fetch.test.ts can assert schema/registry parity (see
// the comment on CachedUsageDataSchema above) and the limits[]-vs-legacy-field
// precedence (see parseUsageApiResponse) without duplicating the shapes/logic.
export const __testing = {
    CachedUsageDataSchema,
    UsageApiResponseSchema,
    fetchFromUsageApi,
    parseUsageApiResponse
};

function getUsageApiBucketUtilization(bucket: UsageApiBucket): number | undefined {
    return bucket === null ? 0 : bucket?.utilization ?? undefined;
}

function findUsageApiLimit(limits: UsageApiLimit[] | null | undefined, kind: string): UsageApiLimit | undefined {
    return limits?.find(limit => limit.kind === kind);
}

// Mirrors the null-bucket placeholder guard for #343 above: a limits[] entry
// reporting 0% with no resets_at is not a real usage window, so the
// limits[] fallback below must not resurrect it as a phantom 0% reading.
//
// weekly_scoped entries naming a concrete model are exempt: accounts with a
// per-model quota report that entry as percent 0 / resets_at null until the
// model is first used in the current window (resets_at fills in on first use,
// percent stays 0), so for those the zero reading is real data - the same
// state a null legacy per-model bucket already reports as 0 via
// getUsageApiBucketUtilization. Accounts without the quota omit the entry
// entirely, so this cannot resurrect a phantom window.
function isPlaceholderUsageApiLimit(limit: UsageApiLimit): boolean {
    if (limit.scope?.model?.display_name) {
        return false;
    }
    return (limit.percent ?? 0) === 0 && (limit.resets_at ?? null) === null;
}

function getUsageApiLimitPercent(limit: UsageApiLimit | undefined): number | undefined {
    return limit && !isPlaceholderUsageApiLimit(limit) ? limit.percent ?? undefined : undefined;
}

function getUsageApiLimitResetAt(limit: UsageApiLimit | undefined): string | undefined {
    return limit && !isPlaceholderUsageApiLimit(limit) ? limit.resets_at ?? undefined : undefined;
}

// Finds a model's weekly quota in the new limits[] array. Display names can
// include a model-family prefix (for example "Claude 3.5 Fable"), so matching
// is case-insensitive and accepts the registry name as a substring.
function findWeeklyScopedLimit(limits: UsageApiLimit[] | null | undefined, modelDisplayName: string): UsageApiLimit | undefined {
    const normalizedModelName = modelDisplayName.toLowerCase();
    return limits?.find(limit => (
        limit.kind === 'weekly_scoped'
        && (limit.scope?.model?.display_name ?? '').toLowerCase().includes(normalizedModelName)
    ));
}

function parseJsonWithSchema<T>(rawJson: string, schema: z.ZodType<T>): T | null {
    try {
        const parsed = schema.safeParse(JSON.parse(rawJson));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

function parseUsageCredentials(rawJson: string): UsageCredentials | null {
    const oauth = parseJsonWithSchema(rawJson, UsageCredentialsSchema)?.claudeAiOauth;
    if (!oauth?.accessToken) {
        return null;
    }

    return {
        accessToken: oauth.accessToken,
        refreshToken: oauth.refreshToken ?? undefined
    };
}

function parseCachedUsageData(rawJson: string): UsageData | null {
    const parsed = parseJsonWithSchema(rawJson, CachedUsageDataSchema);
    if (!parsed) {
        return null;
    }

    const parsedError = UsageErrorSchema.safeParse(parsed.error);

    return {
        sessionUsage: parsed.sessionUsage ?? undefined,
        sessionResetAt: parsed.sessionResetAt ?? undefined,
        weeklyUsage: parsed.weeklyUsage ?? undefined,
        weeklyResetAt: parsed.weeklyResetAt ?? undefined,
        weeklySonnetUsage: parsed.weeklySonnetUsage ?? undefined,
        weeklySonnetResetAt: parsed.weeklySonnetResetAt ?? undefined,
        weeklyOpusUsage: parsed.weeklyOpusUsage ?? undefined,
        weeklyOpusResetAt: parsed.weeklyOpusResetAt ?? undefined,
        weeklyFableUsage: parsed.weeklyFableUsage ?? undefined,
        weeklyFableResetAt: parsed.weeklyFableResetAt ?? undefined,
        extraUsageEnabled: parsed.extraUsageEnabled ?? undefined,
        extraUsageLimit: parsed.extraUsageLimit ?? undefined,
        extraUsageUsed: parsed.extraUsageUsed ?? undefined,
        extraUsageUtilization: parsed.extraUsageUtilization ?? undefined,
        extraUsageCurrency: parsed.extraUsageCurrency ?? undefined,
        error: parsedError.success ? parsedError.data : undefined
    };
}

// One-way fingerprint of the usage credentials, persisted alongside the cache
// so a login switch (e.g. enterprise<->personal, a different account)
// invalidates the cache immediately instead of waiting out the TTL. A
// truncated SHA-256 is a stable identifier, not the token itself, so it is
// safe to write to disk.
function fingerprintUsageToken(token: string): string {
    return createHash('sha256').update(token).digest('hex').slice(0, 16);
}

// Prefer the refresh token so access-token rotation preserves the cache when
// the refresh token is unchanged. Also accept the current access-token hash
// from older caches; the next successful fetch writes the preferred hash.
function getUsageCacheIdentity(credentials: UsageCredentials): UsageCacheIdentity {
    const accessTokenHash = fingerprintUsageToken(credentials.accessToken);
    return {
        preferredHash: credentials.refreshToken ? fingerprintUsageToken(credentials.refreshToken) : accessTokenHash,
        accessTokenHash
    };
}

function readCachedTokenHash(rawJson: string): string | undefined {
    return parseJsonWithSchema(rawJson, CachedTokenHashSchema)?.tokenHash;
}

function tokenHashMatches(cachedHash: string | undefined, identity: UsageCacheIdentity | null): boolean {
    // With no current token we cannot fingerprint-gate, so fall through to the
    // existing no-token handling rather than discarding an otherwise usable cache.
    if (identity === null) {
        return true;
    }
    return cachedHash === identity.preferredHash || cachedHash === identity.accessTokenHash;
}

// Claude Code saves a new refresh token each time it refreshes the access token,
// so a cache written before that refresh names a fingerprint this login no longer
// has. It still belongs to this login when both fingerprints are recorded for the
// same account in usage-account.json. Another account's usage is never accepted.
async function cacheTokenHashMatches(
    cachedHash: string | undefined,
    credentials: UsageCredentials | null,
    cacheIdentity: UsageCacheIdentity | null
): Promise<boolean> {
    if (tokenHashMatches(cachedHash, cacheIdentity)) {
        return true;
    }
    if (cachedHash === undefined || credentials === null || cacheIdentity === null) {
        return false;
    }
    const cachedAccount = findUsageAccount(cachedHash);
    if (cachedAccount === null) {
        return false;
    }
    try {
        return await resolveUsageAccountKey(credentials, cacheIdentity.preferredHash) === cachedAccount.key;
    } catch {
        return false;
    }
}

// parsed is a UsageApiResponseSchema-derived looseObject: declared keys (like
// the legacy seven_day_sonnet/seven_day_opus fallback below) keep their exact
// types, but looseObject's passthrough means indexing by a dynamic string
// (bucket.apiBucketKey) only has `unknown` to offer TS -- hence the cast,
// scoped to this one lookup rather than to the whole parsed object.
function getLegacyUsageApiBucket(parsed: Record<string, unknown>, apiBucketKey: string): UsageApiBucket {
    return parsed[apiBucketKey] as UsageApiBucket;
}

export function parseUsageApiResponse(rawJson: string): UsageData | null {
    const parsed = parseJsonWithSchema(rawJson, UsageApiResponseSchema);
    if (!parsed) {
        return null;
    }

    // Flat five_hour/seven_day buckets are the primary source. On accounts
    // migrated to the limits[] shape those buckets may be missing/null, so
    // each field falls back to the matching limits[] entry independently -
    // the percentage and resets_at can each come from a different source (#503).
    const sessionLimit = findUsageApiLimit(parsed.limits, 'session');
    const weeklyLimit = findUsageApiLimit(parsed.limits, 'weekly_all');

    const result: UsageData = {
        sessionUsage: getUsageApiBucketUtilization(parsed.five_hour) ?? getUsageApiLimitPercent(sessionLimit),
        sessionResetAt: parsed.five_hour?.resets_at ?? getUsageApiLimitResetAt(sessionLimit),
        weeklyUsage: getUsageApiBucketUtilization(parsed.seven_day) ?? getUsageApiLimitPercent(weeklyLimit),
        weeklyResetAt: parsed.seven_day?.resets_at ?? getUsageApiLimitResetAt(weeklyLimit),
        extraUsageEnabled: parsed.extra_usage?.is_enabled ?? undefined,
        extraUsageLimit: parsed.extra_usage?.monthly_limit ?? undefined,
        extraUsageUsed: parsed.extra_usage?.used_credits ?? undefined,
        extraUsageUtilization: parsed.extra_usage?.utilization ?? undefined,
        extraUsageCurrency: parsed.extra_usage?.currency ?? undefined
    };

    for (const bucket of WEEKLY_MODEL_USAGE_BUCKETS) {
        const scopedLimit = findWeeklyScopedLimit(parsed.limits, bucket.modelDisplayName);
        const legacyBucket = bucket.apiBucketKey
            ? getLegacyUsageApiBucket(parsed, bucket.apiBucketKey)
            : undefined;

        // weekly_scoped is authoritative per field. Legacy flat buckets remain
        // a fallback for models/API versions that still populate them.
        setUsageField(
            result,
            bucket.usageField,
            getUsageApiLimitPercent(scopedLimit) ?? getUsageApiBucketUtilization(legacyBucket)
        );
        setUsageField(
            result,
            bucket.resetField,
            getUsageApiLimitResetAt(scopedLimit) ?? legacyBucket?.resets_at ?? undefined
        );
    }

    return result;
}

// Memory caches
let cachedUsageData: UsageData | null = null;
let usageCacheTime = 0;
let usageErrorCacheMaxAge = LOCK_MAX_AGE;
// When the usage API sent cachedUsageData's values, in ms: a cache file's are
// as old as the file, which may have been written hours ago
let usageFetchedAtMs: number | undefined;
// The last good cache each time getStaleUsageOrError serves it after it has
// outlived a refresh, because the usage API couldn't be reached. Like a fresh
// answer, it carries no error.
const staleUsageFallbacks = new WeakSet<UsageData>();

/** Whether fetchUsageData returned this data as a stale fallback that lags the usage API, rather than from the API or a current cache. */
export function isStaleUsageFallback(data: UsageData): boolean {
    return staleUsageFallbacks.has(data);
}

type UsageLockError = z.infer<typeof UsageLockErrorSchema>;

type UsageApiFetchResult = { kind: 'success'; body: string } | { kind: 'rate-limited'; retryAfterSeconds: number } | { kind: 'error' };
interface MacKeychainCredentialCandidate {
    modifiedAt: string | null;
    order: number;
    service: string;
}

// 'miss': the item does not exist, or it holds no usable OAuth login.
// 'unavailable': the keychain could not answer (a timeout, a signal, a spawn
// error or any other exit status), so nothing is known about the login.
type MacKeychainSecretResult = { kind: 'found'; secret: string }
    | { kind: 'miss' }
    | { kind: 'unavailable' };

type MacKeychainCredentialResult = { kind: 'found'; credentials: UsageCredentials }
    | { kind: 'miss' }
    | { kind: 'unavailable' };

function ensureCacheDirExists(): void {
    if (!fs.existsSync(CACHE_DIR)) {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
}

function setCachedUsageError(error: UsageError, now: number, maxAge = LOCK_MAX_AGE): UsageData {
    const errorData: UsageData = { error };
    cachedUsageData = errorData;
    usageCacheTime = now;
    usageErrorCacheMaxAge = maxAge;
    usageFetchedAtMs = undefined;
    return errorData;
}

function cacheUsageData(data: UsageData, now: number, fetchedAtMs: number): UsageData {
    cachedUsageData = data;
    usageCacheTime = now;
    usageErrorCacheMaxAge = LOCK_MAX_AGE;
    usageFetchedAtMs = fetchedAtMs;
    return data;
}

function writeUsageCache(usageData: UsageData, cacheIdentity: UsageCacheIdentity | null): void {
    const cachePath = getUsageFilePath('json');
    // Written beside the cache and renamed over it, so a concurrent reader sees the
    // old file or the new one, never a partial write (see writeCachedAccountEmail)
    const tempPath = `${cachePath}.${process.pid}.tmp`;
    try {
        ensureCacheDirExists();
        fs.writeFileSync(tempPath, JSON.stringify({ ...usageData, tokenHash: cacheIdentity?.preferredHash }));
        fs.renameSync(tempPath, cachePath);
    } catch {
        // Ignore cache write errors
    } finally {
        try {
            fs.unlinkSync(tempPath);
        } catch {
            // Already renamed or never created
        }
    }
}

/**
 * When the usage API sent the values fetchUsageData last returned, in ms, or
 * undefined when no usage data is available. Served from the cache during a rate limit,
 * they can be hours old.
 */
export function getUsageFetchedAtMs(): number | undefined {
    return usageFetchedAtMs;
}

function hasRequiredUsageField(data: UsageData, field: UsageDataField): boolean {
    if (data[field] !== undefined) {
        return true;
    }

    const windowSentinel = WINDOW_RESET_FIELD_SENTINELS[field];
    if (windowSentinel !== undefined && data[windowSentinel] !== undefined) {
        return true;
    }

    // Once the API has reported the extra usage state, missing detail fields are
    // conclusive: accounts without a configured monthly limit never report
    // monthly_limit/utilization, so refetching cannot produce them (#413).
    if (data.extraUsageEnabled !== undefined && EXTRA_USAGE_DETAIL_FIELDS.has(field)) {
        return true;
    }

    // See WEEKLY_MODEL_USAGE_FIELDS: once the core usage state has arrived, a
    // still-missing per-model window is conclusive.
    return (data.sessionUsage !== undefined || data.weeklyUsage !== undefined) && WEEKLY_MODEL_USAGE_FIELDS.has(field);
}

function hasRequiredUsageFields(data: UsageData, requiredFields: readonly UsageDataField[] = []): boolean {
    return requiredFields.every(field => hasRequiredUsageField(data, field));
}

async function getStaleUsageOrError(
    error: UsageError,
    now: number,
    credentials: UsageCredentials | null,
    errorCacheMaxAge = LOCK_MAX_AGE,
    requiredFields: readonly UsageDataField[] = []
): Promise<UsageData> {
    const stale = await readStaleUsageCache(credentials, now);
    if (stale && !stale.data.error) {
        const complete = hasRequiredUsageFields(stale.data, requiredFields);
        if (complete || requiredFields.some(field => hasRequiredUsageField(stale.data, field))) {
            // Widgets share this response: an expired window must not discard
            // another widget's valid fields. Only missing fields use the error.
            const data = complete ? stale.data : { ...stale.data, error };
            if (hasUsageCacheOutlivedRefresh(now)) {
                staleUsageFallbacks.add(data);
            }
            return cacheUsageData(data, now, stale.fetchedAtMs);
        }
    }

    return setCachedUsageError(error, now, errorCacheMaxAge);
}

function normalizeSecurityTimedateValue(rawValue: string): string | null {
    const cleaned = rawValue.replace(/\\000/g, '').replace(/\0/g, '').trim();
    return /^\d{14}Z$/.test(cleaned) ? cleaned : null;
}

function decodeHexAscii(rawHex: string): string | null {
    if (rawHex.length === 0 || rawHex.length % 2 !== 0) {
        return null;
    }

    let decoded = '';

    for (let i = 0; i < rawHex.length; i += 2) {
        const byte = Number.parseInt(rawHex.slice(i, i + 2), 16);
        if (Number.isNaN(byte)) {
            return null;
        }

        decoded += String.fromCharCode(byte);
    }

    return decoded;
}

function parseModifiedTimeFromKeychainBlock(block: string): string | null {
    const quotedMatch = /"mdat"<timedate>=(?:0x[0-9A-Fa-f]+\s+)?"([^"]+)"/.exec(block);
    if (quotedMatch?.[1]) {
        const parsed = normalizeSecurityTimedateValue(quotedMatch[1]);
        if (parsed !== null) {
            return parsed;
        }
    }

    const hexMatch = /"mdat"<timedate>=0x([0-9A-Fa-f]+)/.exec(block);
    if (!hexMatch?.[1]) {
        return null;
    }

    const decoded = decodeHexAscii(hexMatch[1]);
    return decoded ? normalizeSecurityTimedateValue(decoded) : null;
}

function sortMacKeychainCredentialCandidates(a: MacKeychainCredentialCandidate, b: MacKeychainCredentialCandidate): number {
    if (a.modifiedAt !== null && b.modifiedAt !== null && a.modifiedAt !== b.modifiedAt) {
        return b.modifiedAt.localeCompare(a.modifiedAt);
    }

    if (a.modifiedAt !== null && b.modifiedAt === null) {
        return -1;
    }

    if (a.modifiedAt === null && b.modifiedAt !== null) {
        return 1;
    }

    return a.order - b.order;
}

export function parseMacKeychainCredentialCandidates(rawDump: string, servicePrefix = MACOS_USAGE_CREDENTIALS_SERVICE): string[] {
    const blocks = rawDump.split(/(?=^keychain:\s)/m).filter(block => block.trim().length > 0);
    const dedupedCandidates = new Map<string, MacKeychainCredentialCandidate>();
    let order = 0;

    for (const block of blocks) {
        const serviceMatch = /"svce"<blob>="([^"]+)"/.exec(block);
        const service = serviceMatch?.[1];

        if (!service || !service.startsWith(servicePrefix) || service === MACOS_USAGE_CREDENTIALS_SERVICE) {
            continue;
        }

        const candidate: MacKeychainCredentialCandidate = {
            modifiedAt: parseModifiedTimeFromKeychainBlock(block),
            order,
            service
        };
        order += 1;

        const existing = dedupedCandidates.get(service);
        if (!existing || sortMacKeychainCredentialCandidates(candidate, existing) < 0) {
            dedupedCandidates.set(service, candidate);
        }
    }

    return [...dedupedCandidates.values()]
        .sort(sortMacKeychainCredentialCandidates)
        .map(candidate => candidate.service);
}

// `security find-generic-password` exits with 44 when the item does not exist (checked
// on this machine). Only that status is a miss: a timeout, a signal, a spawn error or
// any other status means the keychain could not answer, so the login is unknown.
// dump-keychain has no item-missing status, so its failures are unknown too.
function isKeychainItemMissing(error: unknown): boolean {
    return typeof error === 'object'
        && error !== null
        && 'status' in error
        && error.status === 44;
}

function readMacKeychainSecret(service: string, account?: string): MacKeychainSecretResult {
    try {
        const args = account
            ? ['find-generic-password', '-s', service, '-a', account, '-w']
            : ['find-generic-password', '-s', service, '-w'];
        const secret = execFileSync(
            'security',
            args,
            { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: MACOS_SECURITY_TIMEOUT_MS, windowsHide: true }
        ).trim();
        return { kind: 'found', secret };
    } catch (error) {
        return { kind: isKeychainItemMissing(error) ? 'miss' : 'unavailable' };
    }
}

function readUsageCredentialsFromMacKeychainService(service: string, account?: string): MacKeychainCredentialResult {
    const result = readMacKeychainSecret(service, account);
    if (result.kind !== 'found') {
        return result;
    }

    const credentials = result.secret ? parseUsageCredentials(result.secret) : null;
    return credentials ? { kind: 'found', credentials } : { kind: 'miss' };
}

function getOsUsername(): string | null {
    try {
        return os.userInfo().username;
    } catch {
        return null;
    }
}

// The login keychain can hold several items under one service, differing only by
// account; a service-only lookup returns whichever matches first, which may be an
// entry lacking `claudeAiOauth`. Claude Code reads/writes with an explicit account
// (the OS username), so mirror that.
function readUsageCredentialsFromMacKeychainUserAccount(service: string): MacKeychainCredentialResult {
    const osUsername = getOsUsername();
    return osUsername ? readUsageCredentialsFromMacKeychainService(service, osUsername) : { kind: 'miss' };
}

function listMacKeychainCredentialCandidates(): string[] | { kind: 'miss' | 'unavailable' } {
    try {
        const rawDump = execFileSync(
            'security',
            ['dump-keychain'],
            {
                encoding: 'utf8',
                maxBuffer: MACOS_SECURITY_DUMP_MAX_BUFFER,
                stdio: ['pipe', 'pipe', 'ignore'],
                timeout: MACOS_SECURITY_TIMEOUT_MS,
                windowsHide: true
            }
        );

        return parseMacKeychainCredentialCandidates(rawDump);
    } catch (error) {
        return { kind: isKeychainItemMissing(error) ? 'miss' : 'unavailable' };
    }
}

function readUsageCredentialsFromMacKeychainCandidates(): MacKeychainCredentialResult {
    const candidates = listMacKeychainCredentialCandidates();
    if (!Array.isArray(candidates)) {
        return candidates;
    }

    for (const service of candidates) {
        const result = readUsageCredentialsFromMacKeychainService(service);
        if (result.kind !== 'miss') {
            return result;
        }
    }

    return { kind: 'miss' };
}

function readUsageCredentialsFromCredentialsFile(): UsageCredentials | null {
    try {
        const credFile = path.join(getClaudeConfigDir(), '.credentials.json');
        return parseUsageCredentials(fs.readFileSync(credFile, 'utf8'));
    } catch {
        return null;
    }
}

// Claude Code stores each non-default profile's credential under its own
// keychain service: the plain name plus `-<sha256(configDir)[:8]>`, added
// whenever CLAUDE_CONFIG_DIR is set. CLAUDE_SECURESTORAGE_CONFIG_DIR, when
// present, replaces the hash input (an empty value forces the plain name).
// The hash input is the raw environment value, NFC-normalized but not
// resolved — the goal is to reproduce the exact string Claude Code's own
// service-name builder hashes, not to locate a directory (#521). Returns
// null for the default profile.
export function getMacKeychainConfigDirService(): string | null {
    const rawConfigDir = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? '';
    if (rawConfigDir === '') {
        return null;
    }

    const configDir = rawConfigDir.normalize('NFC');
    const suffix = createHash('sha256').update(configDir).digest('hex').slice(0, 8);
    return `${MACOS_USAGE_CREDENTIALS_SERVICE}-${suffix}`;
}

// The login the keychain holds, or the credentials file's. keychainAvailable is
// false when a keychain read could not answer (see isKeychainItemMissing): the
// file's login is then unverified, and fetchUsageData does not trust it blindly.
interface UsageCredentialsLookup {
    credentials: UsageCredentials | null;
    keychainAvailable: boolean;
}

export function getUsageCredentials(): UsageCredentials | null {
    return lookUpUsageCredentials().credentials;
}

function lookUpUsageCredentials(): UsageCredentialsLookup {
    const fromFile = (keychainAvailable: boolean): UsageCredentialsLookup => ({
        credentials: readUsageCredentialsFromCredentialsFile(),
        keychainAvailable
    });

    if (process.platform !== 'darwin') {
        return fromFile(true);
    }

    const configDirService = getMacKeychainConfigDirService();
    if (configDirService !== null) {
        // A non-default profile owns exactly one keychain service name. On a
        // miss, the plain service and the other suffixed items all belong to
        // other profiles (or MCP servers), so fall through only to the
        // profile's own .credentials.json rather than surface another
        // account's usage.
        const result = readUsageCredentialsFromMacKeychainService(configDirService);
        return result.kind === 'found'
            ? { credentials: result.credentials, keychainAvailable: true }
            : fromFile(result.kind === 'miss');
    }

    // An unavailable keychain stops the lookup here: the other services may
    // belong to other logins, and the file is then checked against the cache.
    const defaultResult = readUsageCredentialsFromMacKeychainService(MACOS_USAGE_CREDENTIALS_SERVICE);
    if (defaultResult.kind === 'found') {
        return { credentials: defaultResult.credentials, keychainAvailable: true };
    }

    if (defaultResult.kind === 'unavailable') {
        return fromFile(false);
    }

    const accountResult = readUsageCredentialsFromMacKeychainUserAccount(MACOS_USAGE_CREDENTIALS_SERVICE);
    if (accountResult.kind === 'found') {
        return { credentials: accountResult.credentials, keychainAvailable: true };
    }

    if (accountResult.kind === 'unavailable') {
        return fromFile(false);
    }

    const candidateResult = readUsageCredentialsFromMacKeychainCandidates();
    return candidateResult.kind === 'found'
        ? { credentials: candidateResult.credentials, keychainAvailable: true }
        : fromFile(candidateResult.kind === 'miss');
}

export function getUsageToken(): string | null {
    return getUsageCredentials()?.accessToken ?? null;
}

// A lookup that finds no OAuth login (an API-key user, a logged-out profile)
// stands for LOCK_MAX_AGE across renders, as it already does within one
// process: on macOS the default profile's lookup can run `security` multiple
// times, including a full keychain dump. The record names the credential stores it
// covers, so one profile's miss never suppresses another profile's lookup.
const NoCredentialsLockSchema = z.object({
    blockedUntil: z.number(),
    source: z.string()
});

function getUsageCredentialsSource(): string {
    return JSON.stringify([getMacKeychainConfigDirService(), getClaudeConfigDir()]);
}

function getUsageCredentialsWithBackoff(now: number): UsageCredentials | null {
    return getUsageCredentialsLookupWithBackoff(now).credentials;
}

function getUsageCredentialsLookupWithBackoff(now: number): UsageCredentialsLookup {
    const source = getUsageCredentialsSource();
    try {
        const lock = parseJsonWithSchema(fs.readFileSync(getUsageFilePath('credentials.lock'), 'utf8'), NoCredentialsLockSchema);
        // Bounded like the usage lock, so a deadline written before the clock
        // was set back cannot stretch the backoff.
        if (lock?.source === source && lock.blockedUntil > now && lock.blockedUntil <= now + LOCK_MAX_AGE) {
            return { credentials: null, keychainAvailable: true };
        }
    } catch {
        // No recorded miss - look the credentials up
    }

    const lookup = lookUpUsageCredentials();
    if (!lookup.credentials) {
        try {
            ensureCacheDirExists();
            fs.writeFileSync(getUsageFilePath('credentials.lock'), JSON.stringify({ blockedUntil: now + LOCK_MAX_AGE, source }));
        } catch {
            // Ignore lock file errors
        }
    }

    return lookup;
}

// A stale cache can outlive its windows (overnight, while the API keeps
// failing). A window whose reset has passed no longer has that usage, so its
// usage and reset are left out rather than shown, as Claude Code drops a
// window from rate_limits once its resets_at passes.
function dropResetWindows(data: UsageData, now: number): UsageData {
    const result: UsageData = { ...data };
    for (const [resetField, usageField] of Object.entries(WINDOW_RESET_FIELD_SENTINELS)) {
        const resetAt = result[resetField as UsageDataField];
        if (typeof resetAt === 'string' && Date.parse(resetAt) <= now * 1000) {
            setUsageField(result, resetField as UsageDataField, undefined);
            setUsageField(result, usageField, undefined);
        }
    }
    return result;
}

/**
 * The login whose usage the status line shows: the usage cache's fingerprint
 * of it (see getUsageCacheIdentity), or null with no OAuth login found. It
 * stays the same across access-token refreshes, and changes with /login.
 */
export function getUsageLoginFingerprint(): string | null {
    const credentials = getUsageCredentialsWithBackoff(Math.floor(Date.now() / 1000));
    return credentials ? getUsageCacheIdentity(credentials).preferredHash : null;
}

async function readStaleUsageCache(credentials: UsageCredentials | null, now: number): Promise<{ data: UsageData; fetchedAtMs: number } | null> {
    try {
        const fetchedAtMs = fs.statSync(getUsageFilePath('json')).mtimeMs;
        const rawCache = fs.readFileSync(getUsageFilePath('json'), 'utf8');
        const cacheIdentity = credentials ? getUsageCacheIdentity(credentials) : null;
        const matches = await cacheTokenHashMatches(readCachedTokenHash(rawCache), credentials, cacheIdentity);
        if (!matches) {
            return null;
        }
        const data = parseCachedUsageData(rawCache);
        return data ? { data: dropResetWindows(data, now), fetchedAtMs } : null;
    } catch {
        return null;
    }
}

// Used when the keychain read failed (it timed out or errored), so the credentials
// file's login is not confirmed. Its cache is trusted when the fingerprint matches,
// or when the same account is proven through cacheTokenHashMatches: that may do one
// leased profile lookup for the file's login, which is not a usage request. A failed
// lookup leaves the login unverified. Otherwise the cache is served while it is
// under an hour old, and a fetch with the file's tokens is not made, since it could
// store another login's usage. A cache a little ahead of this render's clock counts:
// the sampler may have written it while this render waited on the keychain. A cache
// missing the requested fields is served with the 'timeout' error, as the keychain
// did not answer. Null when the login is verified, or when there is no such cache.
async function unverifiedLoginCache(
    credentials: UsageCredentials,
    now: number,
    requiredFields: readonly UsageDataField[] = []
): Promise<{ data: UsageData; fetchedAtMs: number } | null> {
    try {
        const fetchedAtMs = fs.statSync(getUsageFilePath('json')).mtimeMs;
        const rawCache = fs.readFileSync(getUsageFilePath('json'), 'utf8');
        const cacheIdentity = getUsageCacheIdentity(credentials);
        if (await cacheTokenHashMatches(readCachedTokenHash(rawCache), credentials, cacheIdentity)) {
            return null;
        }
        // As the fresh-file check does, a cache up to CACHE_MAX_AGE ahead still counts
        const ageSeconds = now - Math.floor(fetchedAtMs / 1000);
        if (!(ageSeconds < UNVERIFIED_LOGIN_CACHE_MAX_AGE && ageSeconds > -CACHE_MAX_AGE)) {
            return null;
        }
        const data = parseCachedUsageData(rawCache);
        if (!data || data.error) {
            return null;
        }
        const windowsKept = dropResetWindows(data, now);
        return {
            data: hasRequiredUsageFields(windowsKept, requiredFields) ? windowsKept : { ...windowsKept, error: 'timeout' },
            fetchedAtMs
        };
    } catch {
        return null;
    }
}

// A refresh started as the cache expired keeps its in-flight lock, which a
// failed request also leaves in place, for up to LOCK_MAX_AGE, and other
// renders serve the cache through it meanwhile. Only a cache older than that
// has outlived a refresh.
function hasUsageCacheOutlivedRefresh(now: number): boolean {
    try {
        const fileAge = now - Math.floor(fs.statSync(getUsageFilePath('json')).mtimeMs / 1000);
        return Math.abs(fileAge) >= CACHE_MAX_AGE + LOCK_MAX_AGE;
    } catch {
        return true;
    }
}

// Consecutive 429s, kept in the lock file so the count survives the in-flight lock
// that replaces the 429 lock. Zero for a missing or legacy lock file.
function readConsecutiveRateLimits(): number {
    try {
        return parseJsonWithSchema(fs.readFileSync(getUsageFilePath('lock'), 'utf8'), UsageLockSchema)?.consecutiveRateLimits ?? 0;
    } catch {
        return 0;
    }
}

// Every lock write carries the count forward, so only a 429 (which passes its
// new count) or a successful fetch (which passes 0) changes it.
function writeUsageLock(blockedUntil: number, error: UsageLockError, consecutiveRateLimits = readConsecutiveRateLimits()): string {
    const contents = JSON.stringify({
        blockedUntil,
        error,
        ...(consecutiveRateLimits > 0 ? { consecutiveRateLimits } : {})
    });
    try {
        ensureCacheDirExists();
        fs.writeFileSync(getUsageFilePath('lock'), contents);
    } catch {
        // Ignore lock file errors
    }
    return contents;
}

// The server's Retry-After, or the growing backoff when that is longer: 300 s after
// the first 429, doubling for each one after it, up to MAX_RATE_LIMIT_BACKOFF.
function rateLimitBackoffSeconds(retryAfterSeconds: number, consecutiveRateLimits: number): number {
    const grownSeconds = Math.min(MAX_RATE_LIMIT_BACKOFF, DEFAULT_RATE_LIMIT_BACKOFF * 2 ** (consecutiveRateLimits - 1));
    return Math.max(retryAfterSeconds, grownSeconds);
}

type UsageRequestClaim
    = { kind: 'claimed'; inFlightLock: string }
        | { kind: 'locked'; lock: { blockedUntil: number; error: UsageLockError } };

// Takes the in-flight lock for one usage request. The check and the write run under
// the cache lock (withCacheLock), so of several processes that find no active lock,
// exactly one gets it; the others see the lock it holds, or a short 'timeout' lock
// while it is being taken. A crashed holder's lock still expires after LOCK_MAX_AGE.
function claimUsageRequest(now: number): UsageRequestClaim {
    const outcome: { claim?: UsageRequestClaim } = {};
    try {
        ensureCacheDirExists();
    } catch {
        // The lock write below reports nothing either; the request proceeds as before
    }
    withCacheLock(getUsageFilePath('lock'), () => {
        const activeLock = readActiveUsageLock(now);
        if (activeLock) {
            outcome.claim = { kind: 'locked', lock: activeLock };
            return;
        }
        outcome.claim = { kind: 'claimed', inFlightLock: writeUsageLock(now + LOCK_MAX_AGE, 'timeout') };
    });
    return outcome.claim ?? { kind: 'locked', lock: { blockedUntil: now + LOCK_MAX_AGE, error: 'timeout' } };
}

// The sampler writes this on every tick, failed and locked ticks included
function writeSamplerHeartbeat(nowMs: number): void {
    try {
        ensureCacheDirExists();
        fs.writeFileSync(getUsageFilePath('sampler'), JSON.stringify({ atMs: nowMs }));
    } catch {
        // Ignore heartbeat write errors
    }
}

// Alive when the last heartbeat is within SAMPLER_HEARTBEAT_FRESH_MS either way, so
// a heartbeat dated a little ahead (clock skew) counts but one far ahead does not
function isSamplerAlive(nowMs: number): boolean {
    try {
        const heartbeat = parseJsonWithSchema(fs.readFileSync(getUsageFilePath('sampler'), 'utf8'), SamplerHeartbeatSchema);
        return heartbeat !== null && Math.abs(nowMs - heartbeat.atMs) < SAMPLER_HEARTBEAT_FRESH_MS;
    } catch {
        return false;
    }
}

// Remove the lock only while it still holds the in-flight record this process
// wrote. A concurrent render may have replaced it with a 429 Retry-After lock
// in the meantime; deleting that would let the next render fetch inside the
// server's backoff window.
function clearOwnUsageLock(ownContents: string): void {
    try {
        if (fs.readFileSync(getUsageFilePath('lock'), 'utf8') === ownContents) {
            fs.rmSync(getUsageFilePath('lock'), { force: true });
        }
    } catch {
        // Ignore lock file errors
    }
}

function readActiveUsageLock(now: number): { blockedUntil: number; error: UsageLockError } | null {
    let hasValidJsonLock = false;

    try {
        const parsed = parseJsonWithSchema(fs.readFileSync(getUsageFilePath('lock'), 'utf8'), UsageLockSchema);
        if (parsed) {
            hasValidJsonLock = true;
            // Past deadline, or one implausibly far ahead: treat as no lock and
            // fetch. The fetch rewrites the file with a sane deadline, so a
            // poisoned lock self-heals on the very next render.
            if (parsed.blockedUntil > now && parsed.blockedUntil <= now + MAX_LOCK_HORIZON) {
                return {
                    blockedUntil: parsed.blockedUntil,
                    error: parsed.error ?? 'timeout'
                };
            }
            return null;
        }
    } catch {
        // Fall back to the legacy mtime-based lock behavior below.
    }

    if (hasValidJsonLock) {
        return null;
    }

    try {
        const lockStat = fs.statSync(getUsageFilePath('lock'));
        const lockMtime = Math.floor(lockStat.mtimeMs / 1000);
        const blockedUntil = lockMtime + LOCK_MAX_AGE;
        if (blockedUntil > now) {
            return {
                blockedUntil,
                error: 'timeout'
            };
        }
    } catch {
        // Lock file doesn't exist - OK to proceed
    }

    return null;
}

function parseRetryAfterSeconds(headerValue: string | string[] | undefined, nowMs = Date.now()): number | null {
    const rawValue = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const trimmedValue = rawValue?.trim();
    if (!trimmedValue) {
        return null;
    }

    if (/^\d+$/.test(trimmedValue)) {
        const seconds = Number.parseInt(trimmedValue, 10);
        return seconds > 0 ? seconds : null;
    }

    const retryAtMs = Date.parse(trimmedValue);
    if (Number.isNaN(retryAtMs)) {
        return null;
    }

    const retryAfterSeconds = Math.ceil((retryAtMs - nowMs) / 1000);
    return retryAfterSeconds > 0 ? retryAfterSeconds : null;
}

const USAGE_API_HOST = 'api.anthropic.com';
const USAGE_API_PATH = '/api/oauth/usage';
const PROFILE_API_PATH = '/api/oauth/profile';
const USAGE_API_TIMEOUT_MS = 5000;

function getUsageApiProxyUrl(): string | null {
    const proxyUrl = process.env.HTTPS_PROXY?.trim();
    if (proxyUrl === '' || isExcludedFromProxy(USAGE_API_HOST)) {
        return null;
    }

    return proxyUrl ?? null;
}

// autoSelectFamily is a supported net.connect option (Node >= 18.13) passed through by
// https.request, but this @types/node version doesn't declare it on RequestOptions yet.
type UsageApiRequestOptions = https.RequestOptions & { autoSelectFamily?: boolean };

function getUsageApiRequest(token: string, apiPath: string): { options: UsageApiRequestOptions; proxy: ClosableProxyAgent | null } | null {
    const proxyUrl = getUsageApiProxyUrl();

    try {
        const proxy = proxyUrl ? createProxyAgent(proxyUrl) : null;
        return {
            options: {
                hostname: USAGE_API_HOST,
                path: apiPath,
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'anthropic-beta': 'oauth-2025-04-20'
                },
                timeout: USAGE_API_TIMEOUT_MS,
                // Node's Happy Eyeballs family autoselection (default since v20) can fail with
                // ETIMEDOUT well under the request timeout on hosts with broken IPv6 paths,
                // silently freezing usage data on the stale cache. Disable it; curl-style
                // single-family connect is reliable here.
                autoSelectFamily: false,
                ...(proxy ? { agent: proxy.agent } : {})
            },
            proxy
        };
    } catch {
        return null;
    }
}

async function fetchFromUsageApi(token: string, deadlineMs = USAGE_API_TIMEOUT_MS, apiPath = USAGE_API_PATH): Promise<UsageApiFetchResult> {
    const usageRequest = getUsageApiRequest(token, apiPath);
    if (!usageRequest) {
        return { kind: 'error' };
    }

    return new Promise((resolve) => {
        let settled = false;

        const finish = (value: UsageApiFetchResult) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(deadline);
            resolve(value);
        };

        const request = https.request(usageRequest.options, (response) => {
            let data = '';
            response.setEncoding('utf8');

            response.on('data', (chunk: string) => {
                data += chunk;
            });

            response.on('end', () => {
                if (response.statusCode === 200 && data) {
                    finish({ kind: 'success', body: data });
                    return;
                }

                if (response.statusCode === 429) {
                    finish({
                        kind: 'rate-limited',
                        retryAfterSeconds: parseRetryAfterSeconds(response.headers['retry-after']) ?? DEFAULT_RATE_LIMIT_BACKOFF
                    });
                    return;
                }

                finish({ kind: 'error' });
            });
        });

        request.on('error', () => { finish({ kind: 'error' }); });
        request.on('timeout', () => {
            request.destroy();
            finish({ kind: 'error' });
        });
        // `timeout` only covers an idle socket, and behind a proxy the request
        // has none until the proxy answers CONNECT
        const deadline = setTimeout(() => {
            request.destroy();
            usageRequest.proxy?.close();
            finish({ kind: 'error' });
        }, deadlineMs);
        request.end();
    });
}

// The fingerprint of the login fetchUsageData last resolved, so per-login
// state outside the usage cache (today's spend) stays with that login.
let lastUsageAccountKey: string | null = null;
// That login's credentials, which lookUpUsageAccount asks about.
let lastUsageCredentials: UsageCredentials | null = null;

/** The token fingerprint of the login the last usage fetch used, or null when none was found. */
export function getUsageAccountKey(): string | null {
    return lastUsageAccountKey;
}

export async function fetchUsageData(options: FetchUsageDataOptions = {}): Promise<UsageData> {
    const now = Math.floor(Date.now() / 1000);
    const requiredFields = options.requiredFields ?? [];

    // Check memory cache (fast path)
    if (cachedUsageData) {
        const cacheAge = now - usageCacheTime;
        if (!cachedUsageData.error && cacheAge < CACHE_MAX_AGE && hasRequiredUsageFields(cachedUsageData, requiredFields)) {
            return cachedUsageData;
        }
        if (cachedUsageData.error && cacheAge < usageErrorCacheMaxAge) {
            return cachedUsageData;
        }
    }

    // Resolve the credentials up front (before lock/rate-limit checks so auth
    // failures are not masked as timeout) and fingerprint them so the file cache
    // can be invalidated on an account switch: a different login, written by a
    // logout/login, no longer matches the cached fingerprint.
    const lookup = getUsageCredentialsLookupWithBackoff(now);
    const credentials = lookup.credentials;
    const token = credentials?.accessToken ?? null;
    const cacheIdentity = credentials ? getUsageCacheIdentity(credentials) : null;

    // The keychain could not answer, so the file's login is unverified: its cache
    // is served without a usage request, and nothing is written (see unverifiedLoginCache)
    if (credentials && !lookup.keychainAvailable) {
        const unverified = await unverifiedLoginCache(credentials, now, requiredFields);
        if (unverified) {
            // The served cache belongs to another login, so no account is booked for the file's
            lastUsageAccountKey = null;
            lastUsageCredentials = null;
            if (hasUsageCacheOutlivedRefresh(now)) {
                staleUsageFallbacks.add(unverified.data);
            }
            return cacheUsageData(unverified.data, now, unverified.fetchedAtMs);
        }
    }

    lastUsageAccountKey = cacheIdentity?.preferredHash ?? null;
    lastUsageCredentials = credentials;

    // Check file cache
    try {
        const stat = fs.statSync(getUsageFilePath('json'));
        const fileAge = now - Math.floor(stat.mtimeMs / 1000);
        // A file dated ahead of now still counts within one cache lifetime: a
        // concurrent render may have written it after this one read the clock.
        // Further ahead, it was written under a clock since set back, and
        // trusting it would keep that data on screen until real time caught up.
        if (Math.abs(fileAge) < CACHE_MAX_AGE) {
            const rawCache = fs.readFileSync(getUsageFilePath('json'), 'utf8');
            const fileData = parseCachedUsageData(rawCache);
            if (fileData && !fileData.error
                && hasRequiredUsageFields(fileData, requiredFields)
                && await cacheTokenHashMatches(readCachedTokenHash(rawCache), credentials, cacheIdentity)) {
                return cacheUsageData(fileData, now, stat.mtimeMs);
            }
        }
    } catch {
        // File doesn't exist or read error - continue to API call
    }

    if (!token) {
        return getStaleUsageOrError('no-credentials', now, credentials, LOCK_MAX_AGE, requiredFields);
    }

    // While the sampler is alive it keeps the cache fresh, so a render with usable
    // stale data for this account serves that instead of asking the API itself
    if (isSamplerAlive(Date.now())) {
        const stale = await readStaleUsageCache(credentials, now);
        if (stale && !stale.data.error && hasRequiredUsageFields(stale.data, requiredFields)) {
            if (hasUsageCacheOutlivedRefresh(now)) {
                staleUsageFallbacks.add(stale.data);
            }
            return cacheUsageData(stale.data, now, stale.fetchedAtMs);
        }
    }

    const claim = claimUsageRequest(now);
    if (claim.kind === 'locked') {
        return getStaleUsageOrError(
            claim.lock.error,
            now,
            credentials,
            Math.max(1, claim.lock.blockedUntil - now),
            requiredFields
        );
    }
    const inFlightLock = claim.inFlightLock;

    // Fetch from API using Node's https module
    try {
        const response = await fetchFromUsageApi(token);

        if (response.kind === 'rate-limited') {
            const consecutiveRateLimits = readConsecutiveRateLimits() + 1;
            const backoffSeconds = rateLimitBackoffSeconds(response.retryAfterSeconds, consecutiveRateLimits);
            writeUsageLock(now + backoffSeconds, 'rate-limited', consecutiveRateLimits);
            return await getStaleUsageOrError('rate-limited', now, credentials, backoffSeconds, requiredFields);
        }

        if (response.kind === 'error') {
            return await getStaleUsageOrError('api-error', now, credentials, LOCK_MAX_AGE, requiredFields);
        }

        const usageData = parseUsageApiResponse(response.body);
        if (!usageData) {
            writeUsageLock(now + LOCK_MAX_AGE, 'parse-error');
            return await getStaleUsageOrError('parse-error', now, credentials, LOCK_MAX_AGE, requiredFields);
        }

        // Validate we got actual data
        if (usageData.sessionUsage === undefined && usageData.weeklyUsage === undefined) {
            writeUsageLock(now + LOCK_MAX_AGE, 'parse-error');
            return await getStaleUsageOrError('parse-error', now, credentials, LOCK_MAX_AGE, requiredFields);
        }

        writeUsageCache(usageData, cacheIdentity);

        // Clear the in-flight lock written above only once this response satisfies
        // the caller's requested fields. Incomplete 200 responses are cached but
        // still need the short throttle so later renders do not refetch every time.
        if (hasRequiredUsageFields(usageData, requiredFields)) {
            clearOwnUsageLock(inFlightLock);
        } else {
            // A successful fetch is what resets the count of consecutive 429s
            writeUsageLock(now + LOCK_MAX_AGE, 'timeout', 0);
        }

        const data = cacheUsageData(usageData, now, Date.now());
        if (credentials) {
            await recordUsageAccount(credentials);
        }
        return data;
    } catch {
        writeUsageLock(now + LOCK_MAX_AGE, 'parse-error');
        return getStaleUsageOrError('parse-error', now, credentials, LOCK_MAX_AGE, requiredFields);
    }
}

export type FreshUsageResult
    = { kind: 'success'; data: UsageData }
        | { kind: 'locked'; error: UsageError; blockedUntil: number }
        | { kind: 'error'; error: UsageError };

// The sampler and the status line share one API budget and one cache, so the
// status line never needs its own fetch while the sampler runs. This entry point
// skips the CACHE_MAX_AGE short-circuit (it wants a live reading every tick) but
// honours the same usage.lock and writes the same usage.json as fetchUsageData.
export async function fetchFreshUsageData(): Promise<FreshUsageResult> {
    const nowMs = Date.now();
    const now = Math.floor(nowMs / 1000);

    const lookup = lookUpUsageCredentials();
    const credentials = lookup.credentials;
    if (!credentials) {
        return { kind: 'error', error: 'no-credentials' };
    }
    // An unverified login with a cache of another one: no request, and the error
    // says the login cannot be confirmed (the sampler serves no stale cache)
    if (!lookup.keychainAvailable && await unverifiedLoginCache(credentials, now) !== null) {
        return { kind: 'error', error: 'no-credentials' };
    }
    // Only a tick with a login the sampler may use says it is alive: a heartbeat
    // from a sampler without credentials would keep renders off the API forever
    writeSamplerHeartbeat(nowMs);
    const cacheIdentity = getUsageCacheIdentity(credentials);

    const claim = claimUsageRequest(now);
    if (claim.kind === 'locked') {
        return { kind: 'locked', error: claim.lock.error, blockedUntil: claim.lock.blockedUntil };
    }
    const inFlightLock = claim.inFlightLock;

    try {
        const response = await fetchFromUsageApi(credentials.accessToken);

        if (response.kind === 'rate-limited') {
            const consecutiveRateLimits = readConsecutiveRateLimits() + 1;
            writeUsageLock(now + rateLimitBackoffSeconds(response.retryAfterSeconds, consecutiveRateLimits), 'rate-limited', consecutiveRateLimits);
            return { kind: 'error', error: 'rate-limited' };
        }

        if (response.kind === 'error') {
            return { kind: 'error', error: 'api-error' };
        }

        const usageData = parseUsageApiResponse(response.body);
        if (!usageData || (usageData.sessionUsage === undefined && usageData.weeklyUsage === undefined)) {
            writeUsageLock(now + LOCK_MAX_AGE, 'parse-error');
            return { kind: 'error', error: 'parse-error' };
        }

        writeUsageCache(usageData, cacheIdentity);
        clearOwnUsageLock(inFlightLock);
        const data = cacheUsageData(usageData, now, Date.now());
        await recordUsageAccount(credentials);
        return { kind: 'success', data };
    } catch {
        writeUsageLock(now + LOCK_MAX_AGE, 'parse-error');
        return { kind: 'error', error: 'parse-error' };
    }
}

// Today's extra usage spend (daily-spend.ts) has to stay with a login for the
// whole UTC day, and the token fingerprint doesn't: Claude Code saves a new
// refresh token each time it refreshes the access token. The profile endpoint
// names the account and organization the credentials belong to, which a
// refresh doesn't change. Each fingerprint is looked up once, by the profile
// request fetchAccountEmail also makes (lookUpProfile), and the answer kept in
// usage-account.json.
const USAGE_ACCOUNT_CACHE_FILE = path.join(CACHE_DIR, 'usage-account.json');
// Each token refresh adds a fingerprint, a few a day per login; this keeps a
// few days of them for the logins used side by side.
const MAX_CACHED_USAGE_ACCOUNTS = 32;

// Each entry names its fingerprint's account.
const UsageAccountEntriesSchema = z.array(z.object({
    tokenHash: z.string(),
    accountKey: z.string().min(1)
}));

type UsageAccountEntry = z.infer<typeof UsageAccountEntriesSchema>[number];

/** A login told apart by its account rather than its tokens. */
export interface UsageAccount {
    /** The same across token refreshes; another account or organization never has it. */
    key: string;
    /** The token fingerprints known to belong to it, newest first. */
    fingerprints: string[];
}

function readUsageAccountEntries(): UsageAccountEntry[] {
    try {
        return parseJsonWithSchema(fs.readFileSync(USAGE_ACCOUNT_CACHE_FILE, 'utf8'), UsageAccountEntriesSchema) ?? [];
    } catch {
        return [];
    }
}

function withUsageAccountEntry(entries: UsageAccountEntry[], entry: UsageAccountEntry): UsageAccountEntry[] {
    return [entry, ...entries.filter(existing => existing.tokenHash !== entry.tokenHash)].slice(0, MAX_CACHED_USAGE_ACCOUNTS);
}

function findUsageAccount(tokenHash: string): UsageAccount | null {
    const entries = readUsageAccountEntries();
    const accountKey = entries.find(entry => entry.tokenHash === tokenHash)?.accountKey;
    return accountKey === undefined
        ? null
        : { key: accountKey, fingerprints: entries.filter(entry => entry.accountKey === accountKey).map(entry => entry.tokenHash) };
}

// Under the lock: lookups for two logins can answer side by side.
function storeUsageAccountEntry(entry: UsageAccountEntry): void {
    try {
        ensureCacheDirExists();
        withCacheLock(USAGE_ACCOUNT_CACHE_FILE, () => {
            fs.writeFileSync(USAGE_ACCOUNT_CACHE_FILE, JSON.stringify(withUsageAccountEntry(readUsageAccountEntries(), entry)));
        });
    } catch {
        // Not kept, so the next render looks it up again
    }
}

// Claude Code records the signed-in account in .claude.json (oauthAccount)
// at login and does not rewrite it when the credentials change underneath, so
// that record can name a different account than the one the credentials, and
// the usage above, belong to (#538). The profile endpoint answers for the
// credentials themselves.
// Read the old shared cache for existing entries, but never modify it.
const LEGACY_ACCOUNT_EMAIL_CACHE_FILE = path.join(CACHE_DIR, 'account-email.json');
function getAccountEmailPath(tokenHash: string, suffix: 'json' | 'lock' | 'inflight'): string {
    return path.join(CACHE_DIR, `account-email-${tokenHash}.${suffix}`);
}

const ProfileApiResponseSchema = z.looseObject({ account: z.looseObject({ email: z.string().min(1).nullable().optional() }).nullable().optional() });
// The fields Claude Code itself requires of this response, parsed apart from
// the email so that neither part's absence costs the other.
const ProfileAccountIdsSchema = z.looseObject({
    account: z.looseObject({ uuid: z.string().min(1) }),
    organization: z.looseObject({ uuid: z.string().min(1) })
});
const CachedAccountEmailSchema = z.object({
    tokenHash: z.string(),
    email: z.string().min(1)
});
const AccountEmailLockSchema = z.object({
    blockedUntil: z.number(),
    tokenHash: z.string()
});

function readCachedAccountEmail(tokenHash: string): string | null {
    try {
        const entry = parseJsonWithSchema(fs.readFileSync(getAccountEmailPath(tokenHash, 'json'), 'utf8'), CachedAccountEmailSchema);
        if (entry?.tokenHash === tokenHash) {
            return entry.email;
        }
    } catch {
        // Try a matching entry from the previous shared cache.
    }
    try {
        const entries = parseJsonWithSchema(fs.readFileSync(LEGACY_ACCOUNT_EMAIL_CACHE_FILE, 'utf8'), z.array(CachedAccountEmailSchema));
        return entries?.find(entry => entry.tokenHash === tokenHash)?.email ?? null;
    } catch {
        return null;
    }
}

function writeCachedAccountEmail(tokenHash: string, email: string, owner: string): void {
    const cachePath = getAccountEmailPath(tokenHash, 'json');
    const tempPath = `${cachePath}.${owner}.tmp`;
    try {
        fs.writeFileSync(tempPath, JSON.stringify({ tokenHash, email }), { mode: 0o600, flag: 'wx' });
        fs.renameSync(tempPath, cachePath);
    } catch {
        // Ignore cache write errors.
    } finally {
        try {
            fs.unlinkSync(tempPath);
        } catch {
            // Already renamed or never created.
        }
    }
}

// Hold an exclusive lease across the request and its cache/backoff writes.
// A crashed render cannot block future lookups indefinitely. The lease is
// longer than the five-second request deadline; an expired owner cannot write.
const AccountEmailLeaseSchema = z.object({ owner: z.string(), expiresAt: z.number() });
function acquireAccountEmailLease(tokenHash: string, now: number): string | null {
    const leasePath = getAccountEmailPath(tokenHash, 'inflight');
    const owner = randomBytes(16).toString('hex');
    try {
        ensureCacheDirExists();
        try {
            const existing = fs.readFileSync(leasePath, 'utf8');
            const lease = parseJsonWithSchema(existing, AccountEmailLeaseSchema);
            const stale = lease
                ? lease.expiresAt <= now || lease.expiresAt > now + LOCK_MAX_AGE
                : Math.abs(now - fs.statSync(leasePath).mtimeMs / 1000) > LOCK_MAX_AGE;
            if (stale) {
                fs.unlinkSync(leasePath);
            }
        } catch {
            // Missing lease: exclusive creation below arbitrates contenders.
        }
        fs.writeFileSync(leasePath, JSON.stringify({ owner, expiresAt: now + LOCK_MAX_AGE }), { flag: 'wx', mode: 0o600 });
        return owner;
    } catch {
        return null;
    }
}

function ownsAccountEmailLease(tokenHash: string, owner: string): boolean {
    try {
        const lease = parseJsonWithSchema(fs.readFileSync(getAccountEmailPath(tokenHash, 'inflight'), 'utf8'), AccountEmailLeaseSchema);
        return lease?.owner === owner && lease.expiresAt > Math.floor(Date.now() / 1000);
    } catch {
        return false;
    }
}

function releaseAccountEmailLease(tokenHash: string, owner: string): void {
    try {
        if (ownsAccountEmailLease(tokenHash, owner)) {
            fs.unlinkSync(getAccountEmailPath(tokenHash, 'inflight'));
        }
    } catch {
        // Best-effort cleanup; an abandoned lease expires.
    }
}

// A failed lookup holds off only the login it failed for. The deadline is
// bounded like the usage lock's, so one written under a wrong clock cannot
// stop lookups for good.
function readAccountEmailBackoff(tokenHash: string, now: number): number {
    try {
        const lock = parseJsonWithSchema(fs.readFileSync(getAccountEmailPath(tokenHash, 'lock'), 'utf8'), AccountEmailLockSchema);
        return lock?.tokenHash === tokenHash && lock.blockedUntil > now && lock.blockedUntil <= now + MAX_LOCK_HORIZON
            ? lock.blockedUntil
            : 0;
    } catch {
        return 0;
    }
}

function writeAccountEmailLock(tokenHash: string, blockedUntil: number): void {
    try {
        ensureCacheDirExists();
        const deadline = Math.max(blockedUntil, readAccountEmailBackoff(tokenHash, Math.floor(Date.now() / 1000)));
        fs.writeFileSync(getAccountEmailPath(tokenHash, 'lock'), JSON.stringify({ blockedUntil: deadline, tokenHash }));
    } catch {
        // Ignore lock file errors
    }
}

interface ProfileAnswer {
    email: string | null;
    // The account and organization, fingerprinted like the tokens so that
    // neither cache file names them
    accountKey: string | null;
}

function parseProfileAnswer(body: string): ProfileAnswer {
    const ids = parseJsonWithSchema(body, ProfileAccountIdsSchema);
    const accountId = ids ? `${ids.organization.uuid}/${ids.account.uuid}` : null;
    return {
        email: parseJsonWithSchema(body, ProfileApiResponseSchema)?.account?.email ?? null,
        accountKey: accountId === null ? null : `account:${fingerprintUsageToken(accountId)}`
    };
}

// One profile request per login answers both fetchAccountEmail and
// lookUpUsageAccount, each keeping its part in its own cache. It runs under
// the login's lease, and when it leaves out the part the caller asked for,
// it holds that login off. Null when held off, when the lease is another
// render's, or when isAnswered finds that render has answered.
async function lookUpProfile(
    credentials: UsageCredentials,
    tokenHash: string,
    part: keyof ProfileAnswer,
    isAnswered: () => boolean
): Promise<ProfileAnswer | null> {
    const now = Math.floor(Date.now() / 1000);
    if (readAccountEmailBackoff(tokenHash, now)) {
        return null;
    }
    const owner = acquireAccountEmailLease(tokenHash, now);
    if (owner === null) {
        return null;
    }

    try {
        // Another render may have finished between the caller's read and the lease.
        if (isAnswered() || readAccountEmailBackoff(tokenHash, Math.floor(Date.now() / 1000))) {
            return null;
        }
        const response = await fetchFromUsageApi(credentials.accessToken, USAGE_API_TIMEOUT_MS, PROFILE_API_PATH)
            .catch((): UsageApiFetchResult => ({ kind: 'error' }));
        if (!ownsAccountEmailLease(tokenHash, owner)) {
            return null;
        }
        const answer = response.kind === 'success' ? parseProfileAnswer(response.body) : { email: null, accountKey: null };
        if (answer.email !== null) {
            writeCachedAccountEmail(tokenHash, answer.email, owner);
        }
        if (answer.accountKey !== null) {
            storeUsageAccountEntry({ tokenHash, accountKey: answer.accountKey });
        }
        if (answer[part] === null) {
            // Kept within the horizon readAccountEmailBackoff trusts, or a
            // Retry-After further off would be read back as no backoff at all
            const responseTime = Math.floor(Date.now() / 1000);
            writeAccountEmailLock(tokenHash, responseTime + (response.kind === 'rate-limited' ? Math.min(response.retryAfterSeconds, MAX_LOCK_HORIZON) : LOCK_MAX_AGE));
        }
        return answer;
    } finally {
        releaseAccountEmailLease(tokenHash, owner);
    }
}

// The account of a login's fingerprint, from usage-account.json or else asked from
// the profile endpoint once (lookUpProfile holds off the failures). Null when unknown.
async function resolveUsageAccountKey(credentials: UsageCredentials, tokenHash: string): Promise<string | null> {
    if (findUsageAccount(tokenHash) === null) {
        await lookUpProfile(credentials, tokenHash, 'accountKey', () => findUsageAccount(tokenHash) !== null);
    }
    return findUsageAccount(tokenHash)?.key ?? null;
}

// Records the account of the login a successful usage fetch just used, so a later
// token refresh can be matched to the cache. A failed lookup never changes the usage
// result; the next fetch asks again.
async function recordUsageAccount(credentials: UsageCredentials): Promise<void> {
    try {
        await resolveUsageAccountKey(credentials, getUsageCacheIdentity(credentials).preferredHash);
    } catch {
        // Asked again on a later fetch
    }
}

/**
 * The account and organization the last usage fetch's credentials belong to,
 * or null without credentials or while the lookup fails. Asks the profile
 * endpoint at most once per token fingerprint per backoff: 30 seconds after a
 * failure, or a 429's Retry-After, up to a day.
 */
export async function lookUpUsageAccount(): Promise<UsageAccount | null> {
    const credentials = lastUsageCredentials;
    const tokenHash = lastUsageAccountKey;
    if (!credentials || tokenHash === null) {
        return null;
    }

    const cached = findUsageAccount(tokenHash);
    if (cached) {
        return cached;
    }

    const answer = await lookUpProfile(credentials, tokenHash, 'accountKey', () => findUsageAccount(tokenHash) !== null);
    // Read back for the account's other fingerprints, or another render's answer
    const accountKey = answer?.accountKey;
    return findUsageAccount(tokenHash) ?? (accountKey ? { key: accountKey, fingerprints: [tokenHash] } : null);
}

/**
 * Distinguish no OAuth login from a failed lookup for an existing login so
 * the widget never substitutes an unverified account snapshot after failure.
 * Successful answers are cached per login across access-token refreshes.
 */
export async function fetchAccountEmail(): Promise<AccountEmailResult> {
    const now = Math.floor(Date.now() / 1000);
    const credentials = getUsageCredentialsWithBackoff(now);
    if (!credentials) {
        return { status: 'no-credentials' };
    }

    // Keyed like the usage cache: a refreshed access token keeps the entry,
    // and a different login is looked up again.
    const tokenHash = getUsageCacheIdentity(credentials).preferredHash;
    const cached = readCachedAccountEmail(tokenHash);
    if (cached !== null) {
        return { status: 'available', email: cached };
    }

    const answer = await lookUpProfile(credentials, tokenHash, 'email', () => readCachedAccountEmail(tokenHash) !== null);
    // Without an answer of its own, another render's may be cached
    const email = answer ? answer.email : readCachedAccountEmail(tokenHash);
    return email === null ? { status: 'unavailable' } : { status: 'available', email };
}
