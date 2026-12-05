// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Verify the distributed startup through HTTP, including its real Wayland input path.
import { writeFile } from 'node:fs/promises';
import { createKernel } from '../../js/node.ts';
import { createHeadless, encodePNG } from 'wland/headless';
import { verifyAndroidEnvironment } from './environment-check.ts';
import { clickAndroidHome } from './home-input.ts';
import { prepareAndroidInteraction } from './interaction.ts';
import { BootEta } from '../../pages/boot-eta.ts';
import { parseBootAssets } from '../../pages/boot-assets.ts';
import { bindStartupDisks, fetchStartupCheckpoint } from './startup.ts';

const started = performance.now();
const etaReport = process.env.ANDROID_ETA_REPORT;
const timingData = new Map<string, string>();
const timingStorage = { getItem: (key: string) => timingData.get(key) ?? null, setItem: (key: string, value: string) => { timingData.set(key, value); } };
const eta = new BootEta(timingStorage);
const phaseTimes: number[] = [started];
const phase = (step: 1 | 2 | 3 | 4 | 5) => { eta.enter(step); phaseTimes.push(performance.now()); console.log(`HTTP startup phase ${step} at ${((performance.now() - started) / 1000).toFixed(1)}s`); };
const origin = process.env.ANDROID_STARTUP_ORIGIN;
if (!origin) throw new Error('Set ANDROID_STARTUP_ORIGIN to the packaged Pages server');
const timeoutMs = Number(process.env.ANDROID_STARTUP_TIMEOUT_MS ?? 180000);
if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000) throw new Error('Android startup timeout must be between 1000 and 300000 ms');
const signal = AbortSignal.timeout(timeoutMs);
const boot = parseBootAssets(await (await fetch(new URL('android/boot.json', origin), { signal })).json());
if (!boot.startup || !boot.startup.network) throw new Error('Build with a network-enabled prebooted Android artifact');
const asset = (path: string) => {
	const url = new URL(path, origin); url.searchParams.set('v', boot.identity); return url.href;
};
const etaIdentity = `native-headless:${boot.identity}`;
eta.configure(etaIdentity, 'packaged', false, false);
phase(1);
const snapshot = await fetchStartupCheckpoint(asset(`android/startup.${boot.startup.codec === 'gzip' ? 'gz' : 'zst'}`), boot.startup, signal, loaded => {
	eta.transfer(loaded, boot.startup!.bytes);
	if (loaded === boot.startup!.bytes) eta.endTransfer();
});
const urls: [string, string] = [asset('android/system.erofs'), asset('android/vendor.erofs')];
await bindStartupDisks(snapshot, boot.startup, urls, signal);
const vm = await createKernel({
	kernel: asset('runtime/unkernel.wasm'), memoryMiB: 2048, cpus: 1, restore: snapshot,
	gpu: true, display: { width: 360, height: 640 },
	net: { kind: 'net', backend: { kind: 'wisp', servers: process.env.ANDROID_WISP ?? 'wss://wisp.mercurywork.shop/' } },
	disks: urls.map(url => ({ kind: 'http', url, readOnly: true })), signal,
});
let desktop: Awaited<ReturnType<typeof createHeadless>> | undefined;
try {
	phase(2);
	const listener = vm.vsock!.listen(1023);
	desktop = await createHeadless({ link: listener, width: 360, height: 640 });
	phase(3);
	const exec = async (command: string) => {
		const result = await vm.exec('/bin/sh', ['-ec', command], { signal });
		if (result.exitCode) throw new Error(result.stderr || result.stdout || 'Guest command failed');
		return result.stdout;
	};
	const parent = (await exec('cat /tmp/android-init-parent')).trim();
	if (!/^[1-9][0-9]*$/.test(parent)) throw new Error('Missing Android init parent');
	const child = (await exec(`cat /proc/${parent}/task/${parent}/children`)).trim().split(/\s+/)[0];
	if (!child || !/^[1-9][0-9]*$/.test(child)) throw new Error('Missing Android namespace');
	const android = `nsenter -t ${child} -m -p /system/bin/`;
	await exec(`${android}setprop ctl.start lmkd`);
	for (let i = 0; i < 90; i++) {
		if (desktop.windows().length) {
			const pixels = desktop.screenshot().data;
			let visible = 0;
			for (let j = 0; j < pixels.length; j += 4) if (pixels[j]! + pixels[j + 1]! + pixels[j + 2]! > 36) visible++;
			if (visible > 5000) break;
		}
		if (i === 89) throw new Error('Restored display did not draw');
		await exec('sleep 1');
	}
	await verifyAndroidEnvironment({ vm, namespace: child, signal });
	console.log('PASS Android browser theme override, battery/charging simulation and local clock/time zone');
	const homeReady = () => exec(`for i in $(seq 60); do
${android}dumpsys activity activities | grep -q 'topResumedActivity.*com.android.launcher3/' &&
${android}dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -q 'com.android.launcher3/' &&
${android}dumpsys -t 10 activity com.android.launcher3/.uioverrides.QuickstepLauncher > /tmp/android-launcher-ready &&
grep -q 'View Hierarchy:' /tmp/android-launcher-ready &&
! grep -Eq 'FloatingIconView|FloatingWidgetView' /tmp/android-launcher-ready &&
${android}dumpsys window windows | sed -n '/WindowStateAnimator.*NavigationBar/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' &&
${android}dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list > /tmp/android-systemui-ready &&
grep -q 'Dump took' /tmp/android-systemui-ready && exit 0
sleep 1
done
cat /tmp/android-systemui-ready; exit 1`);
	phase(4);
	await homeReady();
	console.log('Launcher ready; preparing Settings and testing Home input');
	const home = () => {
		const window = desktop?.windows().find(item => !item.minimized);
		if (!desktop || !window) throw new Error('Android input surface is unavailable');
		desktop.focus(window);
		clickAndroidHome({ engine: desktop.engine, conn: window.conn, surface: window.surface, width: 360, height: 640 });
	};
	const preparation = await prepareAndroidInteraction({ exec, android, home });
	console.log(`Prepared interaction: Settings ${(preparation.settingsMs / 1000).toFixed(2)}s, real Home click ${(preparation.homeMs / 1000).toFixed(2)}s`);
	phase(5); eta.ready(); eta.complete();
	if (etaReport) {
		const next = new BootEta(timingStorage); next.configure(etaIdentity, 'packaged', false, false);
		if (!next.view().measured) throw new Error('Successful native startup did not calibrate ETA');
		await writeFile(etaReport, JSON.stringify({ environment: 'native/headless, not browser timing', phaseSeconds: phaseTimes.slice(1).map((end, index) => (end - phaseTimes[index]!) / 1000), samples: [...timingData.values()].map(value => JSON.parse(value)), nextStartup: next.view() }, null, 2));
	}
	const readyMs = performance.now() - started;
	console.log(`HTTP startup ready in ${(readyMs / 1000).toFixed(1)}s including download and decompression`);
	await writeFile('/tmp/android-startup-initial.png', await encodePNG(desktop.screenshot()));
	console.log(await exec(`${android}dumpsys activity activities | grep topResumedActivity`));
	const successes = `${android}logcat -d -s BrowserHome:I '*:S' | grep -c 'Network HTTP 200' || true`;
	const before = Number((await exec(successes)).trim());
	if (!Number.isSafeInteger(before) || before < 0) throw new Error('Invalid Android network log count');
	await exec(`${android}am start -n dev.unkernel.home/.HomeActivity -a dev.unkernel.home.CHECK_NETWORK`);
	await exec(`for i in $(seq 60); do [ \"$(${successes})\" -gt ${before} ] && exit 0; sleep 1; done; exit 1`);
	await exec(`${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	await homeReady();
	await writeFile('/tmp/android-startup-after-network.png', await encodePNG(desktop.screenshot()));
	await exec(`${android}am start -n dev.unkernel.home/.HomeActivity; ${android}dumpsys -t 30 activity dev.unkernel.home/.HomeActivity | grep -q 'View Hierarchy:'; sleep 2`);
	const toolsFrame = desktop.screenshot().data.slice();
	const settingsStarted = performance.now();
	desktop.pointerMove(180, 199); desktop.click(180, 200);
	for (let attempt = 0; ; attempt++) {
		const pixels = desktop.screenshot().data;
		let changed = 0;
		for (let i = 0; i < Math.min(pixels.length, 360 * 80 * 4); i += 4) if (pixels[i] !== toolsFrame[i] || pixels[i + 1] !== toolsFrame[i + 1] || pixels[i + 2] !== toolsFrame[i + 2]) changed++;
		if (changed >= 10000) break;
		if (attempt >= 300) throw new Error('Settings click did not draw after startup restore');
		await exec('sleep .1');
	}
	const settingsClickMs = performance.now() - settingsStarted;
	await exec(`${android}dumpsys activity activities | grep -q 'topResumedActivity.*com.android.settings/'`);
	await exec(`${android}dumpsys -t 120 activity top | grep -q 'View Hierarchy:'`);
	console.log(`Settings pointer click drew in ${(settingsClickMs / 1000).toFixed(2)}s after HTTP restore`);

	await exec(`for i in $(seq 60); do ${android}dumpsys window windows | sed -n '/WindowStateAnimator.*NavigationBar/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' && exit 0; sleep 1; done; exit 1`);
	home();
	await exec(`for i in $(seq 90); do ${android}dumpsys activity activities | grep -q 'topResumedActivity.*com.android.launcher3/' && exit 0; sleep 1; done; exit 1`);
	await homeReady();
	console.log('Actual navigation-bar Home click returned to the stock launcher');
	await writeFile('/tmp/android-startup-restored.png', await encodePNG(desktop.screenshot()));
	await writeFile('/tmp/android-startup-timing.json', JSON.stringify({ readyMs, settingsClickMs, pointerHttps200: true, checkpointBytes: boot.startup.bytes }, null, 2));
	console.log('Android HTTPS 200 and actual Wayland Settings/Home clicks passed after HTTP checkpoint restore');
} finally { desktop?.dispose(); await vm.stop(); }
