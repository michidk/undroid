// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitGpuSize, makeEdid } from '../js/core/virtio-gpu.ts';
import { androidPerformance, compileAndroidApps, packagedPerformanceMatches, performanceKey, performanceRuntime } from '../guest/android/performance.ts';

test('performance configurations isolate startups and set density before init', () => {
	const keys = new Set<string>();
	for (const cpus of [1, 2, 4, 8]) for (const [display, width, height, density] of [
		['small', 240, 426, 120], ['standard', 360, 640, 160],
		['1080p', 1080, 1920, 480], ['1440p', 1440, 2560, 640],
	] as const) for (const compile of ['off', 'speed']) {
		const config = androidPerformance(new URLSearchParams({ cpus: String(cpus), display, compile }));
		assert.deepEqual(config, { cpus, display, compile, width, height, density });
		assert.match(performanceRuntime('UNDROID_LOW_RAM=0\nUNDROID_DENSITY=160\n', config), new RegExp(`UNDROID_DENSITY=${density}`));
		keys.add(performanceKey(config));
	}
	assert.equal(keys.size, 32, 'different CPU, display or compilation state must never share a checkpoint');
	for (const cpu of ['0', '3', '16', '8.0', '08']) assert.throws(() => androidPerformance(new URLSearchParams({ cpus: cpu })));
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
	for (const display of ['small', '1080p', '1440p']) assert.equal(packagedPerformanceMatches(androidPerformance(new URLSearchParams({ display })), 1, true, true), false);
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


test('Full HD and QHD reach virtio-gpu at native resolution without EDID downscaling', () => {
	for (const [display, width, height, density] of [['1080p', 1080, 1920, 480], ['1440p', 1440, 2560, 640]] as const) {
		const config = androidPerformance(new URLSearchParams({ display }));
		const mode = fitGpuSize({ width: config.width, height: config.height, dpi: config.density });
		assert.deepEqual(mode, { width, height, dpi: density });
		const edid = makeEdid(mode);
		assert.equal(edid[56]! | ((edid[58]! >> 4) << 8), width);
		assert.equal(edid[59]! | ((edid[61]! >> 4) << 8), height);
	}
});


test('low-memory policy is opt-in, applied before init, and isolated in checkpoint keys', () => {
    const normal = androidPerformance(new URLSearchParams());
    const low = androidPerformance(new URLSearchParams('memory=low'));
    assert.equal(low.memory, 'low');
    assert.equal(normal.memory, undefined);
    assert.notEqual(performanceKey(low), performanceKey(normal));
    assert.throws(() => androidPerformance(new URLSearchParams('memory=invalid')));
    const runtime = 'UNDROID_LOW_RAM=0\nUNDROID_DENSITY=160\n';
    assert.match(performanceRuntime(runtime, low), /UNDROID_LOW_RAM=1/);
    assert.match(performanceRuntime(runtime, normal), /UNDROID_LOW_RAM=0/);
    assert.equal(packagedPerformanceMatches(low, 1, true, true), false, 'packaged pre-init overlay already contains the standard memory policy');
});
