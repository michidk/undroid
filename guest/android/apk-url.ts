// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export function apkUrl(value: string): string {
	let url: URL;
	try { url = new URL(value); } catch { throw new Error('Enter a complete HTTPS URL to an APK.'); }
	if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('APK links must use HTTPS without credentials or a fragment.');
	return url.href;
}
