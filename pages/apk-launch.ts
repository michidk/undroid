// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { apkUrl } from '../guest/android/apk-url.ts';

export type ApkLaunch = { mode: 'desktop' } | { mode: 'app'; url: string };

export function readLaunchTarget(mode: string, url: string): ApkLaunch {
	if (mode === 'desktop') return { mode };
	if (mode === 'app') return { mode, url: apkUrl(url.trim()) };
	throw new Error('Choose Home screen or an app to start.');
}

/** A valid APK link starts a session; an absent parameter leaves setup in control. */
export function readApkLaunch(search: URLSearchParams): ApkLaunch {
	if (!search.has('apk')) return { mode: 'desktop' };
	return { mode: 'app', url: apkUrl(search.get('apk') ?? '') };
}
