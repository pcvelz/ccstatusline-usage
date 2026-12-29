import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
    CURRENT_VERSION,
    DEFAULT_SETTINGS,
    SettingsSchema,
    SettingsSchema_v1,
    type InstallationMetadata,
    type Settings
} from '../types/Settings';

import type { SkippedWidgetHooks } from './hooks';
import {
    deepEqual,
    stripLegacyDefaultLayout
} from './legacy-default-layouts';
import {
    detectVersion,
    migrateConfig,
    needsMigration,
    normalizeVersionlessConfig
} from './migrations';
import { getPackageVersion } from './terminal';
import { upgradeLegacyWidgetTypes } from './widgets';

// Use fs.promises directly (always available in modern Node.js)
const readFile = fs.promises.readFile;
const writeFile = fs.promises.writeFile;
const mkdir = fs.promises.mkdir;
const rename = fs.promises.rename;
const unlink = fs.promises.unlink;
const lstat = fs.promises.lstat;
const readlink = fs.promises.readlink;
const realpath = fs.promises.realpath;
const stat = fs.promises.stat;

// Resolved on every call, not once at import time: tests replace os.homedir()
// with a temp directory after this module has loaded, and the default path has
// to follow so an install test can never touch the developer's real file.
function getDefaultSettingsPath(): string {
    return path.join(os.homedir(), '.config', 'ccstatusline', 'settings.json');
}

let settingsPath = getDefaultSettingsPath();
let lastLoadError: string | null = null;
// What the last load holds in memory but could not back up before rewriting:
// a migration, or a legacy default layout cleanup. The file keeps the original
// until a backup of it can be written (see saveSettings).
let heldChange: 'migration' | 'layout' | null = null;

export function getConfigLoadError(): string | null {
    return lastLoadError;
}

// The settings file that `--config <filePath>` loads, or the default one without it
export function resolveConfigPath(filePath?: string): string {
    return filePath ? path.resolve(filePath) : getDefaultSettingsPath();
}

// Why the settings in use, though the user's own, differ from what the file holds
export function getConfigLoadNotice(): string | null {
    if (heldChange === 'migration') {
        return 'settings.json could not be backed up before migrating';
    }
    if (heldChange === 'layout') {
        return 'settings.json could not be backed up before updating the default layout';
    }
    return null;
}

export function initConfigPath(filePath?: string): void {
    settingsPath = resolveConfigPath(filePath);
    // A change held for the previous file doesn't apply to this one
    heldChange = null;
}

export function getConfigPath(): string {
    return settingsPath;
}

export function isCustomConfigPath(): boolean {
    return settingsPath !== getDefaultSettingsPath();
}

interface SettingsPaths {
    configDir: string;
    settingsPath: string;
}

interface AtomicWriteTarget {
    targetPath: string;
    tempDir: string;
}

function getSettingsPaths(): SettingsPaths {
    return {
        configDir: path.dirname(settingsPath),
        settingsPath
    };
}

export async function ensureDir(dir: string): Promise<void> {
    try {
        await mkdir(dir, { recursive: true });
    } catch (err: unknown) {
        // On Windows, mkdir { recursive: true } can still throw EEXIST
        // for junction points, symlinks, or certain filesystem edge cases.
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST')
            throw err;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getErrorCode(error: unknown): string | undefined {
    return typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : undefined;
}

async function resolveSymlinkTarget(linkPath: string): Promise<string> {
    try {
        return await realpath(linkPath);
    } catch (error) {
        if (getErrorCode(error) !== 'ENOENT') {
            throw error;
        }

        const linkTarget = await readlink(linkPath);
        return path.resolve(path.dirname(linkPath), linkTarget);
    }
}

async function resolveAtomicWriteTarget(paths: SettingsPaths): Promise<AtomicWriteTarget> {
    try {
        const stats = await lstat(paths.settingsPath);
        if (!stats.isSymbolicLink()) {
            return {
                targetPath: paths.settingsPath,
                tempDir: paths.configDir
            };
        }

        const targetPath = await resolveSymlinkTarget(paths.settingsPath);
        return {
            targetPath,
            tempDir: path.dirname(targetPath)
        };
    } catch (error) {
        if (getErrorCode(error) === 'ENOENT') {
            return {
                targetPath: paths.settingsPath,
                tempDir: paths.configDir
            };
        }

        throw error;
    }
}

// The permissions of the file a save replaces, so a private settings file
// stays private; a new file gets the usual default
async function getReplacedFileMode(filePath: string): Promise<number> {
    try {
        return (await stat(filePath)).mode & 0o777;
    } catch {
        return 0o666;
    }
}

async function writeSettingsJson(settings: unknown, paths: SettingsPaths): Promise<void> {
    await ensureDir(paths.configDir);

    // Write to a unique temp file in the same directory, then atomically rename
    // over the target. A concurrent reader (e.g. the statusline render path firing
    // mid-save) sees either the complete old file or the complete new file, never a
    // torn write. Same idiom as git.ts:writePersistentCache.
    const writeTarget = await resolveAtomicWriteTarget(paths);
    const tempPath = path.join(
        writeTarget.tempDir,
        `${path.basename(writeTarget.targetPath)}.${process.pid}.${Date.now()}.tmp`
    );
    const mode = await getReplacedFileMode(writeTarget.targetPath);
    try {
        await writeFile(tempPath, JSON.stringify(settings, null, 2), { encoding: 'utf-8', mode });
        await rename(tempPath, writeTarget.targetPath);
    } catch (error) {
        try {
            await unlink(tempPath);
        } catch { /* best-effort cleanup; ignore */ }
        throw error;
    }
}

// Before a load-driven rewrite (a migration, or a legacy default layout cleanup)
// replaces the file, the original is kept beside it at backupPath, byte for byte.
// It gets the original's permissions, since custom commands can carry credentials,
// and is recreated because an existing file keeps its own permissions when overwritten.
async function writeBackup(original: Buffer, backupPath: string, paths: SettingsPaths): Promise<void> {
    const mode = await getReplacedFileMode(paths.settingsPath);
    try {
        await unlink(backupPath);
    } catch (error) {
        if (getErrorCode(error) !== 'ENOENT') {
            throw error;
        }
    }
    await writeFile(backupPath, original, { mode });
}

// The bytes of settings.json and the backup a save must write before replacing
// them, or null when the file holds nothing that would be lost: missing, unreadable,
// not JSON, already migrated and not carrying a legacy default layout. A file whose
// layout equals the CURRENT default is not backed up either: replacing it changes
// nothing, so there is nothing to recover.
async function readUnmigratedSettings(paths: SettingsPaths): Promise<{ original: Buffer; backupPath: string } | null> {
    let original: Buffer;
    try {
        original = await readFile(paths.settingsPath);
    } catch (error) {
        if (getErrorCode(error) === 'ENOENT') {
            return null;
        }
        throw error;
    }

    let data: unknown;
    try {
        data = JSON.parse(original.toString('utf-8'));
    } catch {
        return null;
    }
    if (needsMigration(data, CURRENT_VERSION)) {
        return {
            original,
            backupPath: `${paths.settingsPath}.v${detectVersion(data)}.bak`
        };
    }
    if (isRecord(data)) {
        const normalized = normalizeVersionlessConfig(data);
        const source = isRecord(normalized) ? normalized : data;
        const cleaned = stripLegacyDefaultLayout(source);
        if (cleaned && !deepEqual(source.lines, DEFAULT_SETTINGS.lines)) {
            return {
                original,
                backupPath: `${paths.settingsPath}.layout.bak`
            };
        }
    }
    return null;
}

function inMemoryDefaults(): Settings {
    // Defaults held in memory only (version included via the schema default).
    // Returned on recovery without writing, so a malformed file is preserved.
    return SettingsSchema.parse({});
}

// Shown when a legacy default layout is replaced by the current one
const LAYOUT_UPDATE_MESSAGE = {
    message: 'ccstatusline: default layout updated with new widgets, launch the TUI to customize',
    remaining: 5
};

// The shape of a Settings object written to the user's file. The layout is
// written only when it differs from the built-in default: defaults live in the
// app, so a file that never customized the layout keeps following them and
// widgets added to the default later still reach that user. A saved custom
// layout is stamped customLayout so a later default is never mistaken for an
// old default and cleaned up. `version` is always written.
function settingsForWrite(settings: Settings): Record<string, unknown> {
    const forWrite: Record<string, unknown> = { ...settings, version: CURRENT_VERSION };
    delete forWrite.customLayout;
    if (deepEqual(settings.lines, DEFAULT_SETTINGS.lines)) {
        delete forWrite.lines;
    } else {
        forWrite.customLayout = true;
    }
    return forWrite;
}

/**
 * Load ccstatusline settings from disk.
 *
 * Recovery contract: if the file cannot be read or fails validation, loadSettings
 * NEVER overwrites it — it returns built-in defaults in memory, records the reason
 * (see getConfigLoadError), and leaves the file untouched for the user to fix. A
 * missing file returns the built-in defaults too, without writing anything: the
 * defaults live in the app, and the user's file is created on the first save. The
 * file is written only when a readable config is migrated to the current version,
 * or when it still carries a legacy default layout frozen into it by an older
 * version — and then only after the migrated/cleaned result validates first AND
 * the original has been backed up beside it (see writeBackup). If that backup
 * can't be written, the new settings are returned in memory only (see
 * getConfigLoadNotice) and the next load or save tries the backup again. A file
 * whose layout equals the CURRENT default is never rewritten for that alone, so a
 * settings.json symlinked to config/default-settings.json stays byte-identical.
 * All writes go through writeSettingsJson, which is atomic (temp file + rename),
 * and follow symlinks so a linked config keeps its link.
 */
export async function loadSettings(): Promise<Settings> {
    lastLoadError = null;
    heldChange = null;
    const paths = getSettingsPaths();

    try {
        // Check if settings file exists
        if (!fs.existsSync(paths.settingsPath))
            return inMemoryDefaults();

        const original = await readFile(paths.settingsPath);
        const content = original.toString('utf-8');
        let rawData: unknown;

        try {
            rawData = JSON.parse(content);
        } catch {
            console.error('Failed to parse settings.json, using defaults (file left unchanged)');
            lastLoadError = 'settings.json is not valid JSON';
            return inMemoryDefaults();
        }

        // A config without a version is v1, unless it holds settings that came after v1:
        // then needsMigration reports none and it is validated as the current version
        const hasVersion = typeof rawData === 'object' && rawData !== null && 'version' in rawData;
        let migratedFrom: number | null = null;
        if (needsMigration(rawData, CURRENT_VERSION)) {
            if (!hasVersion) {
                // Parse as v1 to validate before migration
                const v1Result = SettingsSchema_v1.safeParse(rawData);
                if (!v1Result.success) {
                    console.error('Invalid v1 settings format, using defaults (file left unchanged):', v1Result.error);
                    lastLoadError = 'settings.json is not in a valid format';
                    return inMemoryDefaults();
                }
            }

            // Migrate to the current version (persisted below, only once it validates)
            migratedFrom = detectVersion(rawData);
            rawData = migrateConfig(rawData, CURRENT_VERSION);
        } else {
            rawData = normalizeVersionlessConfig(rawData);
        }

        // One-time cleanup of files older versions wrote with the full default
        // layout frozen in: drop a listed legacy default layout unless the user
        // customized on purpose, so the file follows the current default again.
        let layoutStripped: Record<string, unknown> | null = null;
        let linesBeforeCleanup: unknown;
        if (isRecord(rawData)) {
            linesBeforeCleanup = rawData.lines;
            layoutStripped = stripLegacyDefaultLayout(rawData);
            if (layoutStripped) {
                rawData = layoutStripped;
            }
        }
        // A listed layout that IS the current default needs no rewrite: the result
        // is identical. This also keeps a settings.json symlinked to
        // config/default-settings.json byte-identical.
        const layoutWasCurrentDefault = layoutStripped !== null
            && deepEqual(linesBeforeCleanup, DEFAULT_SETTINGS.lines);
        if (layoutStripped && !layoutWasCurrentDefault) {
            // Announce the new widgets the current default carries; persisted with
            // the cleanup below, so it lands in memory and on disk together
            rawData = { ...(rawData as Record<string, unknown>), updatemessage: LAYOUT_UPDATE_MESSAGE };
        }

        // At this point, data should be in current format
        // Parse with main schema which will apply all defaults (a missing version included)
        const result = SettingsSchema.safeParse(rawData);
        if (!result.success) {
            console.error('Failed to parse settings, using defaults (file left unchanged):', result.error);
            lastLoadError = 'settings.json is not in a valid format';
            return inMemoryDefaults();
        }

        // What a rewrite of the file, if any, will hold and where the original is
        // kept first. A migration always persists (its backup is enough when a
        // legacy layout was cleaned in the same load: one write). A legacy default
        // layout older than the current one persists on its own.
        let toWrite: Record<string, unknown> | null = null;
        let backupPath: string | null = null;
        if (migratedFrom !== null) {
            toWrite = rawData as Record<string, unknown>;
            backupPath = `${paths.settingsPath}.v${migratedFrom}.bak`;
        } else if (layoutStripped && !layoutWasCurrentDefault) {
            toWrite = rawData as Record<string, unknown>;
            backupPath = `${paths.settingsPath}.layout.bak`;
        }

        // Persist a rewrite only after the new result validates and the original
        // is backed up, so a rewrite can never overwrite the user's file unrecoverably.
        if (toWrite !== null && backupPath !== null) {
            try {
                await writeBackup(original, backupPath, paths);
            } catch {
                // Without the backup, the new settings serve this run from memory and
                // aren't written. The update message waits as well, since counting it
                // down rewrites the file.
                heldChange = migratedFrom !== null ? 'migration' : 'layout';
                const { updatemessage, ...migrated } = result.data;
                return {
                    ...migrated,
                    lines: upgradeLegacyWidgetTypes(migrated.lines)
                };
            }
            await writeSettingsJson(toWrite, paths);
        }

        return {
            ...result.data,
            lines: upgradeLegacyWidgetTypes(result.data.lines)
        };
    } catch (error) {
        console.error('Error loading settings, using defaults:', error);
        lastLoadError = 'settings.json could not be read';
        return inMemoryDefaults();
    }
}

/** Saves settings and syncs widget hooks; returns the hooks the sync couldn't add, if any. */
export async function saveSettings(settings: Settings): Promise<SkippedWidgetHooks | null> {
    const paths = getSettingsPaths();

    // Replacing a file whose rewrite is held in memory keeps its original first, and
    // fails without writing if that still can't be done. The file is read again, as it
    // may have changed since the load: edited, which needs those bytes kept instead, or
    // rewritten by another run, which has kept its own backup that this mustn't replace.
    if (heldChange) {
        const unmigrated = await readUnmigratedSettings(paths);
        if (unmigrated) {
            await writeBackup(unmigrated.original, unmigrated.backupPath, paths);
        }
        heldChange = null;
    }

    await writeSettingsJson(settingsForWrite(settings), paths);

    // Sync widget hooks to Claude settings
    try {
        const { syncWidgetHooks } = await import('./hooks');
        return await syncWidgetHooks(settings);
    } catch {
        // Ignore hook sync failures
        return null;
    }
}

export type ImportValidationResult
    = | { status: 'valid'; data: Settings; presentKeys: (keyof Settings)[] }
        | { status: 'invalid'; reason: string };

function expandPath(filePath: string): string {
    if (filePath.startsWith('~/') || filePath === '~') {
        return path.join(os.homedir(), filePath.slice(2));
    }
    return filePath;
}

export async function exportConfig(settings: Settings, filePath: string): Promise<void> {
    const expanded = expandPath(filePath);
    const exportData = { ...settings, exportedBy: getPackageVersion() };
    await mkdir(path.dirname(expanded), { recursive: true });
    await writeFile(expanded, JSON.stringify(exportData, null, 2), 'utf-8');
}

export async function validateImportFile(filePath: string): Promise<ImportValidationResult> {
    const expanded = expandPath(filePath);
    let raw: string;
    try {
        raw = await readFile(expanded, 'utf-8');
    } catch {
        return { status: 'invalid', reason: `Cannot read file: ${expanded}` };
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return { status: 'invalid', reason: 'File is not valid JSON' };
    }

    if (
        typeof parsed === 'object'
        && parsed !== null
        && 'version' in parsed
        && typeof parsed.version === 'number'
        && parsed.version > CURRENT_VERSION
    ) {
        return {
            status: 'invalid',
            reason: `Config version ${parsed.version} is newer than supported version ${CURRENT_VERSION}`
        };
    }

    const migrated = needsMigration(parsed, CURRENT_VERSION)
        ? migrateConfig(parsed, CURRENT_VERSION)
        : normalizeVersionlessConfig(parsed);

    // Importing an export an older version wrote of an untouched install would
    // otherwise freeze that old default layout in: clean it like a load does, so
    // the merge keeps the current default.
    const effective = isRecord(migrated)
        ? stripLegacyDefaultLayout(migrated) ?? migrated
        : migrated;

    const result = SettingsSchema.safeParse(effective);
    if (!result.success) {
        return { status: 'invalid', reason: `Invalid config format: ${result.error.issues[0]?.message ?? 'unknown error'}` };
    }

    // The keys the file holds that survived migration: a merge applies what the
    // file sets, never the version and update message a migration adds, nor a
    // default standing in for a value the v1 migration dropped as invalid
    const migratedKeys = new Set(Object.keys(effective as Record<string, unknown>));
    const presentKeys = Object.keys(parsed as Record<string, unknown>)
        .filter((key): key is keyof Settings => migratedKeys.has(key) && key in result.data);

    return { status: 'valid', data: result.data, presentKeys };
}

const IMPORT_EXCLUDED_KEYS = ['installation', 'version', 'updatemessage', 'exportedBy', 'customLayout'] as const;
type ImportExcludedKey = typeof IMPORT_EXCLUDED_KEYS[number];

export function applyImport(
    current: Settings,
    imported: Settings,
    mode: 'replace' | 'merge',
    presentKeys: readonly (keyof Settings)[] = Object.keys(imported) as (keyof Settings)[]
): Settings {
    const mergeKeys = new Set(presentKeys);
    const importedClean = Object.fromEntries(
        Object.entries(imported).filter(([k]) => !IMPORT_EXCLUDED_KEYS.includes(k as ImportExcludedKey)
            && (mode === 'replace' || mergeKeys.has(k as keyof Settings))
        )
    ) as Partial<Settings>;

    if (mode === 'replace') {
        return SettingsSchema.parse({
            ...importedClean,
            installation: current.installation
        });
    }
    return { ...current, ...importedClean };
}

export async function saveInstallationMetadata(metadata: InstallationMetadata | undefined): Promise<void> {
    const paths = getSettingsPaths();
    if (!metadata && !fs.existsSync(paths.settingsPath)) {
        return;
    }

    const settings = await loadSettings();

    // If the existing settings.json couldn't be read, don't overwrite it just to
    // record installation metadata — that would discard the user's (recoverable)
    // file. Metadata is non-critical and is persisted on the next clean save.
    if (getConfigLoadError() !== null) {
        console.error('Skipping installation-metadata write: settings.json is unreadable (left unchanged).');
        return;
    }
    // Nor when the load just failed to back it up before rewriting: writing would
    // put the new settings over it with no copy of the original
    if (getConfigLoadNotice() !== null) {
        console.error('Skipping installation-metadata write: settings.json could not be backed up before migrating (left unchanged).');
        return;
    }

    const withMetadata: Settings & { version: number } = {
        ...settings,
        version: CURRENT_VERSION
    };

    if (metadata) {
        withMetadata.installation = metadata;
    } else {
        delete withMetadata.installation;
    }

    await writeSettingsJson(settingsForWrite(withMetadata), paths);
}
