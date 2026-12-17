// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { apkUrl } from './apk-url.ts';
import { FDROID, installApkUrl, installLocalApk, validateApk, type ApkSession } from './apk.ts';

/** A failed browser request leaves Android/WISP available; cancellation never starts a fallback. */
export async function downloadBrowserApk(source: string, signal: AbortSignal, progress: (label: string) => void): Promise<File | undefined> {
	let response: Response | undefined;
	try {
		signal.throwIfAborted();
		const url = apkUrl(source);
		progress('Downloading APK in your browser…');
		response = await fetch(url, { mode: 'cors', credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(300000)]) });
		if (!response.ok || !response.body) throw new Error(`APK download failed (HTTP ${response.status}).`);
		if (response.url) apkUrl(response.url);
		let bytes = 0;
		const body = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
			transform(chunk, controller) {
				bytes += chunk.byteLength;
				progress(`Downloading APK in your browser: ${(bytes / 1048576).toFixed(1)} MiB`);
				controller.enqueue(chunk);
			},
		}));
		const blob = await new Response(body).blob();
		validateApk(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
		if (url === FDROID.url) {
			const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
			if (hash !== FDROID.sha256) throw new Error('The F-Droid download does not match the pinned release checksum.');
		}
		signal.throwIfAborted();
		progress(`APK downloaded in your browser (${(blob.size / 1048576).toFixed(1)} MiB). Waiting for Android…`);
		return new File([blob], 'download.apk', { type: 'application/vnd.android.package-archive' });
	} catch {
		if (!signal.aborted) progress('Browser download unavailable. Android needs WISP to download this APK.');
		return undefined;
	} finally {
		if (response && !response.bodyUsed) await response.body?.cancel().catch(() => {});
	}
}

export async function installBrowserApk({ session, source, download, progress, allowGuest }: {
	session: ApkSession; source: string; download?: Promise<File | undefined>;
	progress: (label: string) => void; allowGuest: boolean;
}): Promise<string | undefined> {
	const file = await (download ?? downloadBrowserApk(source, session.signal, progress));
	session.signal.throwIfAborted();
	if (file) {
		progress('Passing the downloaded APK into Android and installing…');
		const name = await installLocalApk(session, new Uint8Array(await file.arrayBuffer()));
		if (name) return name;
		progress('Confirming the installed app through Android…');
	}
	if (!allowGuest) throw new Error('This APK needs the Android download fallback. Enable Internet through WISP, or upload a local APK.');
	return installApkUrl(session, source, progress);
}
