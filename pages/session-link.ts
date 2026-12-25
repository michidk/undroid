// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { launchDefaults, parseLaunchSettings, type readLaunchSettings } from './launch-settings.ts';
import { DEFAULT_RELAYS, networkSearch, type NetworkSettings } from './network.ts';
import type { ApkLaunch } from './apk-launch.ts';

export function sessionLink(base: URL, performance: ReturnType<typeof readLaunchSettings>, network: NetworkSettings, target: ApkLaunch): URL {
	const url = new URL(base);
	for (const key of ['cpus', 'display', 'graphics', 'compile', 'net', 'wisp', 'apk', 'config', 'memory']) url.searchParams.delete(key);
	for (const [key, value] of Object.entries(parseLaunchSettings(performance))) {
		if (value !== launchDefaults[key as keyof typeof launchDefaults]) url.searchParams.set(key, value);
	}
	if (network.mode === 'offline') url.searchParams.set('net', 'off');
	else if (network.servers.length !== DEFAULT_RELAYS.length || network.servers.some((server, index) => server !== DEFAULT_RELAYS[index])) {
		for (const [key, value] of networkSearch(network)) if (key === 'wisp') url.searchParams.append(key, value);
	}
	if (target.mode === 'app') url.searchParams.set('apk', target.url);
	// A completely default Home link still needs to override saved preferences.
	if (!['cpus', 'display', 'graphics', 'compile', 'net', 'wisp', 'apk', 'memory'].some(key => url.searchParams.has(key))) url.searchParams.set('config', 'default');
	return url;
}
