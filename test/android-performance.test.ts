// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { androidPerformance, compileAndroidApps, packagedPerformanceMatches, performanceKey, performanceRuntime } from '../guest/android/performance.ts';

test('performance configurations isolate startups and set density before init', () => {
	const keys = new Set<string>();
	for (const cpus of [1, 2, 4]) for (const display of ['standard', 'small']) for (const compile of ['off', 'speed']) {
		const config = androidPerformance(new URLSearchParams({ cpus: String(cpus), display, compile }));
		assert.equal(config.cpus, cpus);
		assert.equal(config.width, display === 'small' ? 240 : 360);
		assert.match(performanceRuntime('ro.sf.lcd_density=160\n', config), new RegExp(`ro.sf.lcd_density=${config.density}`));
		keys.add(performanceKey(config));
	}
	assert.equal(keys.size, 12, 'different CPU, display or compilation state must never share a checkpoint');
	assert.throws(() => androidPerformance(new URLSearchParams('cpus=3')));
	assert.throws(() => androidPerformance(new URLSearchParams('display=unknown')));
	assert.throws(() => androidPerformance(new URLSearchParams('compile=unknown')));
	assert.throws(() => performanceRuntime('changed runtime', androidPerformance(new URLSearchParams())));
});

test('packaged startup can seed compilation but cannot change CPUs, output or network', () => {
	for (const compile of ['off', 'speed']) {
		const config = androidPerformance(new URLSearchParams({ compile }));
		assert.equal(packagedPerformanceMatches(config, 1, true, true), true);
		assert.equal(packagedPerformanceMatches(config, 1, true, false), false);
		assert.equal(packagedPerformanceMatches(config, 2, true, true), false);
	}
	assert.equal(packagedPerformanceMatches(androidPerformance(new URLSearchParams('display=small')), 1, true, true), false);
});

test('compilation refuses a success command unless ART confirms compiled code', async () => {
	await assert.rejects(compileAndroidApps(async command => command.includes("<<'ANDROID_COMPILE_PACKAGE'") ? 'Success\n' : '[status=verify]', ''), /ART did not confirm/);
	await assert.rejects(compileAndroidApps(async () => 'Failure', ''), /did not compile/);
	const packages: string[] = [];
	const compiled = new Set<string>();
	const changed = await compileAndroidApps(async command => {
		if (command.startsWith('for attempt')) return '0-1 r-xp /data/dalvik-cache/arm64/system@system_ext@priv-app@Settings@Settings.apk@classes.dex\n0-1 r-xp /data/dalvik-cache/arm64/system@system_ext@priv-app@TrebuchetQuickStep@TrebuchetQuickStep.apk@classes.dex\n0-1 r-xp /data/dalvik-cache/arm64/system@system_ext@priv-app@SystemUI@SystemUI.apk@classes.dex';
		const name = command.match(/^package=(.+)$/m)?.[1] ?? command.trim().split(' ').at(-1)!;
		if (command.includes("<<'ANDROID_COMPILE_PACKAGE'")) { compiled.add(name); return 'Success\n'; }
		return compiled.has(name) ? '[status=speed]' : '[status=verify]';
	}, '', name => packages.push(name));
	assert.equal(changed, true);
	assert.deepEqual(packages, ['com.android.settings', 'com.android.launcher3', 'com.android.systemui']);
	assert.equal(compiled.size, 3);
	const reused = await compileAndroidApps(async command => {
		if (command.startsWith('sh -s')) return 'ready';
		assert.ok(!command.includes("<<'ANDROID_COMPILE_PACKAGE'") && !command.includes('force-stop'), 'reuse compiled apps without recompiling or restarting them');
		if (command.startsWith('for attempt')) return '0-1 r-xp /data/dalvik-cache/arm64/@Settings.apk@classes.dex\n0-1 r-xp /data/dalvik-cache/arm64/@TrebuchetQuickStep.apk@classes.dex\n0-1 r-xp /data/dalvik-cache/arm64/@SystemUI.apk@classes.dex';
		return '[status=speed]';
	}, '');
	assert.equal(reused, false);
});


test('a speed filter without executable app mappings fails and returns Home', async () => {
	const commands: string[] = [];
	await assert.rejects(compileAndroidApps(async command => {
		commands.push(command);
		if (command.startsWith('sh -s')) return 'ready';
		return '[status=speed]';
	}, ''), /did not load executable compiled code for com.android.settings/);
	assert.match(commands.at(-1)!, /category.HOME/);
});

test('an unverified preparation recompiles Settings even when ART reports speed', async () => {
	const compiled: string[] = [];
	await compileAndroidApps(async command => {
		if (command.includes("<<'ANDROID_COMPILER_SETUP'")) return 'pending';
		if (command.includes("<<'ANDROID_COMPILE_PACKAGE'")) {
			compiled.push(command.match(/^package=(.+)$/m)![1]!);
			return 'Success';
		}
		if (command.startsWith('for attempt')) return ['Settings', 'TrebuchetQuickStep', 'SystemUI']
			.map(apk => `0-1 r-xp /data/dalvik-cache/arm64/@${apk}.apk@classes.dex`).join('\n');
		return '[status=speed]';
	}, '');
	assert.deepEqual(compiled, ['com.android.settings']);
});
