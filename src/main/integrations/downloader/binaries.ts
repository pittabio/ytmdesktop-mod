import { app, net } from "electron";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import log from "electron-log";
import crypto from "node:crypto"; // SHA256

const inflateRaw = promisify(zlib.inflateRaw);

export interface BinaryProgressCtx {
    signal: AbortSignal;
    onStatus: (text: string, percent: number | null) => void;
}

const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const exe = (name: string) => (isWin ? `${name}.exe` : name);

const isValidFile = (p: string) =>
fs.stat(p).then(
    s => s.isFile() && s.size > 0,
    () => false
);

const YTDLP_UPDATE_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000; // 3 giorni
const YTDLP_RETRY_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 ore dopo un errore
const YTDLP_UPDATE_TIMEOUT_MS = 60_000;

let cachedDir: string | null = null;

export async function getBinDir(): Promise<string> {
    if (cachedDir) return cachedDir;

    const candidates: string[] = [];
    if (!isMac) {
        candidates.push(path.join(app.isPackaged ? path.dirname(process.execPath) : app.getAppPath(), "ytdlp-bin"));
    }
    candidates.push(path.join(app.getPath("userData"), "ytdlp-bin"));

    for (const dir of candidates) {
        try {
            await fs.mkdir(dir, { recursive: true });
            const probe = path.join(dir, ".write-test");
            await fs.writeFile(probe, "");
            await fs.rm(probe, { force: true });
            cachedDir = dir;
            log.info("[Downloader] ytdlp-bin folder:", dir);
            return dir;
        } catch {
            /* folder not writable, try next */
        }
    }
    throw new Error("No writable folder available for ytdlp-bin");
}

async function findInPath(name: string): Promise<string | null> {
    const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
    if (isMac) dirs.push("/opt/homebrew/bin", "/usr/local/bin");
    for (const d of dirs) {
        if (await isValidFile(path.join(d, exe(name)))) return d;
    }
    return null;
}

async function downloadToFile(url: string, dest: string, label: string, ctx: BinaryProgressCtx): Promise<string> {
    const res = await net.fetch(url, { signal: ctx.signal });
    if (!res.ok || !res.body) throw new Error(`${label}: download failed (HTTP ${res.status})`);
    const total = Number(res.headers.get("content-length")) || 0;
    const out = createWriteStream(dest);
    const hash = crypto.createHash("sha256");
    const finished = new Promise<void>((resolve, reject) => {
        out.on("finish", resolve);
        out.on("error", reject);
    });
    let received = 0;
    let lastEmit = 0;
    const reader = res.body.getReader();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.length;
            hash.update(value);
            if (!out.write(value)) await new Promise<void>(r => out.once("drain", r));
            const now = Date.now();
            if (now - lastEmit > 100) {
                lastEmit = now;
                ctx.onStatus(`Downloading ${label}…`, total ? (received / total) * 100 : null);
            }
        }
    } catch (err) {
        out.destroy();
        await fs.rm(dest, { force: true });
        throw err;
    }
    out.end();
    await finished;
    return hash.digest("hex");
}

async function fetchExpectedSha256(checksumUrl: string, assetName: string, label: string, ctx: BinaryProgressCtx): Promise<string> {
    ctx.onStatus(`Verifying ${label} checksum…`, null);
    const res = await net.fetch(checksumUrl, { signal: ctx.signal });
    if (!res.ok) throw new Error(`${label}: checksum download failed (HTTP ${res.status})`);
    const text = await res.text();
    for (const rawLine of text.split(/\r?\n/)) {
        const match = rawLine.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
        if (match && match[2].trim() === assetName) {
            return match[1].toLowerCase();
        }
    }
    throw new Error(`${label}: SHA-256 entry not found for "${assetName}"`);
}

async function downloadVerified(
    baseUrl: string,
    checksumFile: string,
    assetName: string,
    dest: string,
    label: string,
    ctx: BinaryProgressCtx
): Promise<void> {
    const expected = await fetchExpectedSha256(baseUrl + checksumFile, assetName, label, ctx);
    const actual = await downloadToFile(baseUrl + assetName, dest, label, ctx);
    if (actual !== expected) {
        await fs.rm(dest, { force: true });
        throw new Error(`${label}: SHA-256 verification failed (expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…)`);
    }
    log.info(`[Downloader] Verified SHA-256 for ${label} (${assetName})`);
}

async function extractZip(zipPath: string, wanted: Record<string, string>): Promise<void> {
    const buf = await fs.readFile(zipPath);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error("Invalid zip file");

    const count = buf.readUInt16LE(eocd + 10);
    let off = buf.readUInt32LE(eocd + 16);
    const found = new Set<string>();

    for (let n = 0; n < count; n++) {
        if (buf.readUInt32LE(off) !== 0x02014b50) break;
        const method = buf.readUInt16LE(off + 10);
        const compSize = buf.readUInt32LE(off + 20);
        const nameLen = buf.readUInt16LE(off + 28);
        const extraLen = buf.readUInt16LE(off + 30);
        const commentLen = buf.readUInt16LE(off + 32);
        const localOff = buf.readUInt32LE(off + 42);
        const name = buf.toString("utf8", off + 46, off + 46 + nameLen);
        off += 46 + nameLen + extraLen + commentLen;

        const key = Object.keys(wanted).find(k => name === k || name.endsWith("/" + k));
        if (!key) continue;

        const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
        const data = buf.subarray(dataStart, dataStart + compSize);
        if (method !== 0 && method !== 8) throw new Error(`Unsupported zip compression method ${method}`);

        await fs.writeFile(wanted[key], method === 0 ? data : await inflateRaw(data));
        found.add(key);
    }

    for (const key of Object.keys(wanted)) {
        if (!found.has(key)) throw new Error(`"${key}" not found in ${path.basename(zipPath)}`);
    }
}

function runCmd(cmd: string, args: string[], signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const p = spawn(cmd, args, { windowsHide: true, stdio: "ignore", signal });
        p.on("error", reject);
        p.on("close", code => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with code ${code}`))));
    });
}

async function withTempDir<T>(parentDir: string, prefix: string, fn: (tmpDir: string) => Promise<T>): Promise<T> {
    const tmpDir = path.join(parentDir, `.${prefix}-tmp`);
    // Pulisce eventuali residui di una chiusura forzata precedente
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.mkdir(tmpDir, { recursive: true });
    try {
        return await fn(tmpDir);
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
}

async function promoteBinary(stagedPath: string, targetPath: string): Promise<void> {
    if (!(await isValidFile(stagedPath))) {
        throw new Error(`Extracted file is missing or empty: ${path.basename(targetPath)}`);
    }
    if (!isWin) await fs.chmod(stagedPath, 0o755);
    await fs.rename(stagedPath, targetPath);
}

async function maybeUpdateYtDlp(target: string, dir: string, ctx: BinaryProgressCtx): Promise<void> {
    const stampPath = path.join(dir, ".yt-dlp-checked");
    let lastChecked = 0;
    try {
        lastChecked = Number(await fs.readFile(stampPath, "utf8")) || 0;
    } catch {
        // Prima esecuzione con stamp: usa la data del file esistente
        try {
            lastChecked = (await fs.stat(target)).mtimeMs;
        } catch {
            lastChecked = 0;
        }
    }

    if (Date.now() - lastChecked < YTDLP_UPDATE_INTERVAL_MS) return;

    ctx.onStatus("Checking for yt-dlp updates…", null);
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(YTDLP_UPDATE_TIMEOUT_MS)]);
    try {
        await runCmd(target, ["-U"], signal);
        await fs.writeFile(stampPath, String(Date.now()), "utf8");
        log.info("[Downloader] yt-dlp update check completed");
    } catch (err) {
        if (ctx.signal.aborted) throw err;
        log.warn("[Downloader] yt-dlp update failed, keeping current binary:", err);
        const retryAt = Date.now() - YTDLP_UPDATE_INTERVAL_MS + YTDLP_RETRY_INTERVAL_MS;
        await fs.writeFile(stampPath, String(retryAt), "utf8").catch(() => undefined);
    }
}

const inFlight = new Map<string, Promise<unknown>>();

function singleFlight<T>(key: string, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    const prev = inFlight.get(key);
    const next = (prev ? prev.catch(() => undefined) : Promise.resolve()).then(() => {
        if (signal.aborted) throw signal.reason ?? new Error("Aborted");
        return fn();
    });
    const tracked = next.finally(() => {
        if (inFlight.get(key) === tracked) inFlight.delete(key);
    });
        inFlight.set(key, tracked);
        return tracked;
}

export async function ensureYtDlp(ctx: BinaryProgressCtx): Promise<string> {
    return singleFlight("yt-dlp", ctx.signal, async () => {
        const onPath = await findInPath("yt-dlp");
        if (onPath) return path.join(onPath, exe("yt-dlp"));

        const dir = await getBinDir();
        const target = path.join(dir, exe("yt-dlp"));
        if (await isValidFile(target)) {
            await maybeUpdateYtDlp(target, dir, ctx);
            return target;
        }

        const base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
        const asset = isWin ? "yt-dlp.exe" : isMac ? "yt-dlp_macos" : process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
        await withTempDir(dir, "yt-dlp", async tmpDir => {
            const staged = path.join(tmpDir, exe("yt-dlp"));
            await downloadVerified(base, "SHA2-256SUMS", asset, staged, "yt-dlp", ctx);
            await promoteBinary(staged, target);
        });
        await fs.writeFile(path.join(dir, ".yt-dlp-checked"), String(Date.now()), "utf8").catch(() => undefined);
        return target;
    });
}

export async function ensureDeno(ctx: BinaryProgressCtx): Promise<string> {
    return singleFlight("deno", ctx.signal, async () => {

        const onPath = await findInPath("deno");
        if (onPath) return path.join(onPath, exe("deno"));

        const dir = await getBinDir();
        const target = path.join(dir, exe("deno"));
        if (await isValidFile(target)) return target;

        const base = "https://github.com/denoland/deno/releases/latest/download/";
        const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
        const triple = isWin ? "x86_64-pc-windows-msvc" : isMac ? `${arch}-apple-darwin` : `${arch}-unknown-linux-gnu`;
        const asset = `deno-${triple}.zip`;
        await withTempDir(dir, "deno", async tmpDir => {
            const zip = path.join(tmpDir, "deno.zip");
            const staged = path.join(tmpDir, exe("deno"));
            await downloadVerified(base, `${asset}.sha256sum`, asset, zip, "Deno", ctx);
            ctx.onStatus("Extracting Deno…", null);
            await extractZip(zip, { [exe("deno")]: staged });
            await promoteBinary(staged, target);
        });

        return target;
    });
}

export async function ensureFfmpeg(ctx: BinaryProgressCtx): Promise<string> {
    return singleFlight("ffmpeg", ctx.signal, async () => {
        const dir = await getBinDir();
        if ((await isValidFile(path.join(dir, exe("ffmpeg")))) && (await isValidFile(path.join(dir, exe("ffprobe"))))) {
            return dir;
        }

        const onPath = await findInPath("ffmpeg");
        if (onPath && (await isValidFile(path.join(onPath, exe("ffprobe"))))) {
            return onPath;
        }

        if (isMac) throw new Error("ffmpeg not found. Install it with Homebrew: brew install ffmpeg");

        const base = "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/";
        await withTempDir(dir, "ffmpeg", async tmpDir => {
            const stagedFfmpeg = path.join(tmpDir, exe("ffmpeg"));
            const stagedFfprobe = path.join(tmpDir, exe("ffprobe"));
            if (isWin) {
                const zip = path.join(tmpDir, "ffmpeg.zip");
                await downloadVerified(base, "checksums.sha256", "ffmpeg-master-latest-win64-gpl.zip", zip, "ffmpeg", ctx);
                ctx.onStatus("Extracting ffmpeg…", null);
                await extractZip(zip, {
                    "bin/ffmpeg.exe": stagedFfmpeg,
                    "bin/ffprobe.exe": stagedFfprobe
                });
            } else {
                const archive = path.join(tmpDir, "ffmpeg.tar.xz");
                const name = process.arch === "arm64" ? "linuxarm64" : "linux64";
                await downloadVerified(base, "checksums.sha256", `ffmpeg-master-latest-${name}-gpl.tar.xz`, archive, "ffmpeg", ctx);
                ctx.onStatus("Extracting ffmpeg…", null);
                await runCmd(
                    "tar",
                    ["-xJf", archive, "-C", tmpDir, "--strip-components=2", "--wildcards", "*/bin/ffmpeg", "*/bin/ffprobe"],
                    ctx.signal
                );
            }
            await promoteBinary(stagedFfmpeg, path.join(dir, exe("ffmpeg")));
            await promoteBinary(stagedFfprobe, path.join(dir, exe("ffprobe")));
        });
        return dir;
    });
}
