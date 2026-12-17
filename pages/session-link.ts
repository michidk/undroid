// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { parseLaunchSettings, type readLaunchSettings } from './launch-settings.ts';
import { networkSearch, type NetworkSettings } from './network.ts';
import type { ApkLaunch } from './apk-launch.ts';

export function sessionLink(base: URL, performance: ReturnType<typeof readLaunchSettings>, network: NetworkSettings, target: ApkLaunch): URL {
	const url = new URL(base);
	for (const [key, value] of Object.entries(parseLaunchSettings(performance))) url.searchParams.set(key, value);
	for (const key of ['net', 'wisp', 'apk']) url.searchParams.delete(key);
	for (const [key, value] of networkSearch(network)) url.searchParams.append(key, value);
	if (target.mode === 'app') url.searchParams.set('apk', target.url);
	return url;
}
