// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveAndroidHome } from '../guest/android/interaction.ts';

test('Home resolution accepts the image launcher after package-manager diagnostics', async () => {
	const component = await resolveAndroidHome({ android: 'nsenter -t 42 -m -p /system/bin/', exec: async command => {
		assert.equal(command, 'nsenter -t 42 -m -p /system/bin/cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME');
		return 'priority=0 preferredOrder=0 match=0x108000\norg.lineageos.launcher/.HomeActivity\n';
	} });
	assert.equal(component, 'org.lineageos.launcher/.HomeActivity');
});

test('Home resolution rejects missing launchers and shell syntax', async () => {
	for (const output of ['', 'No activity found', 'dev.home/.Home;reboot', "dev.home/.Home'", 'dev.home/Home Activity']) {
		await assert.rejects(resolveAndroidHome({ android: '', exec: async () => output }), /no resolvable Home/);
	}
});


test('Settings FallbackHome is not accepted as a ready stock launcher', async () => {
    await assert.rejects(resolveAndroidHome({ android: '', exec: async () => 'com.android.settings/.FallbackHome\n' }), /launcher is not ready/);
});
