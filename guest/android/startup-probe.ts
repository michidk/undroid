// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Verify the distributed startup through HTTP, including its native evdev input path.
import { writeFile } from 'node:fs/promises';
import { createKernel } from '../../js/node.ts';
import { startAndroidDisplay, encodePNG } from './display.ts';
import { verifyAndroidEnvironment } from './environment-check.ts';
import { clickAndroidHome } from './home-input.ts';
import { prepareAndroidInteraction, resolveAndroidHome } from './interaction.ts';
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
if (!boot.startup || !boot.startup.network || !('phase' in boot.startup) || boot.startup.phase !== 'preinit') throw new Error('Build with a network-enabled pre-init Android artifact');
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
const urls: [string] = [asset('android/system.erofs')];
await bindStartupDisks(snapshot, boot.startup, urls, signal);
const vm = await createKernel({
	kernel: asset('runtime/unkernel.wasm'), memoryMiB: 2048, cpus: 1, restore: snapshot,
	gpu: true, display: { width: 360, height: 640 },
	net: { kind: 'net', backend: { kind: 'wisp', servers: process.env.ANDROID_WISP ?? 'wss://wisp.mercurywork.shop/' } },
	disks: urls.map(url => ({ kind: 'http', url, readOnly: true })), signal,
});
let display: Awaited<ReturnType<typeof startAndroidDisplay>> | undefined;
try {
	phase(2);
	display = await startAndroidDisplay(vm, '/tmp');
	phase(3);
	const exec = async (command: string, input?: Uint8Array) => {
		const result = await vm.exec('/bin/sh', ['-ec', command], { signal, input });
		if (result.exitCode) throw new Error(result.stderr || result.stdout || 'Guest command failed');
		return result.stdout;
	};
	await exec('test ! -e /tmp/android-init-parent; cat > /tmp/start-android', new Uint8Array(await (await fetch(asset('android/start-init.sh'), { signal })).arrayBuffer()));
	await exec('setsid /bin/unshare -m -p -f --mount-proc=/android/proc /bin/sh /tmp/start-android </dev/null >/tmp/android-init.log 2>&1 & echo $! > /tmp/android-init-parent');
	const parent = (await exec('cat /tmp/android-init-parent')).trim();
	if (!/^[1-9][0-9]*$/.test(parent)) throw new Error('Missing Android init parent');
	const child = (await exec(`for i in $(seq 600); do for child in $(cat /proc/${parent}/task/${parent}/children 2>/dev/null); do if [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed 2>/dev/null)" = 1 ]; then echo "$child"; exit 0; fi; break; done; sleep 1; done; exit 1`)).trim();
	if (!/^[1-9][0-9]*$/.test(child)) throw new Error('Missing booted Android namespace');
	const android = `nsenter -t ${child} -m -p /system/bin/`;
	await exec(`${android}cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton; ${android}cmd settings put secure navigation_mode 0; ${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	const homeComponent = await resolveAndroidHome({ exec, android });
	const homePackage = homeComponent.split('/')[0]!;
	for (let i = 0; i < 90; i++) {
		const frame = await vm.readFrame();
		if (frame) {
			const pixels = frame.data;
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
${android}dumpsys activity activities | grep topResumedActivity | grep -Fq '${homePackage}/' &&
${android}dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -Fq '${homePackage}/' &&
${android}dumpsys -t 10 activity ${homeComponent} > /tmp/android-launcher-ready &&
grep -q 'View Hierarchy:' /tmp/android-launcher-ready &&
! grep -Eq 'FloatingIconView|FloatingWidgetView' /tmp/android-launcher-ready &&
${android}dumpsys window windows | sed -En '/WindowStateAnimator.*(NavigationBar|Taskbar)/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' &&
${android}dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list > /tmp/android-systemui-ready &&
grep -q 'Dump took' /tmp/android-systemui-ready && exit 0
sleep 1
done
cat /tmp/android-systemui-ready; exit 1`);
	phase(4);
	await homeReady();
	console.log('Launcher ready; preparing Settings and testing Home input');
	const home = () => {
		if (!vm.evdev) throw new Error('Native Android input is unavailable');
		return clickAndroidHome({ evdev: vm.evdev });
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
	await writeFile('/tmp/android-startup-initial.png', await encodePNG(await display.screenshot()));
	console.log(await exec(`${android}dumpsys activity activities | grep topResumedActivity`));
	const successes = `${android}logcat -d -s BrowserHome:I '*:S' | grep -c 'Network HTTP 200' || true`;
	const before = Number((await exec(successes)).trim());
	if (!Number.isSafeInteger(before) || before < 0) throw new Error('Invalid Android network log count');
	await exec(`${android}am start -n dev.unkernel.home/.HomeActivity -a dev.unkernel.home.CHECK_NETWORK`);
	await exec(`for i in $(seq 60); do [ \"$(${successes})\" -gt ${before} ] && exit 0; sleep 1; done; exit 1`);
	await exec(`${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	await homeReady();
	await writeFile('/tmp/android-startup-after-network.png', await encodePNG(await display.screenshot()));
	await exec(`${android}am start -n dev.unkernel.home/.HomeActivity; ${android}dumpsys -t 30 activity dev.unkernel.home/.HomeActivity | grep -q 'View Hierarchy:'; sleep 2`);
	const toolsFrame = (await display.screenshot()).data.slice();
	const settingsStarted = performance.now();
	if (!vm.evdev) throw new Error('Native Android input is unavailable');
	vm.evdev.moveTo(0.5, 200 / 640); vm.evdev.tabletButton(0x110, true); vm.evdev.tabletButton(0x110, false);
	for (let attempt = 0; ; attempt++) {
		const pixels = (await display.screenshot()).data;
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

	await exec(`for i in $(seq 60); do ${android}dumpsys window windows | sed -En '/WindowStateAnimator.*(NavigationBar|Taskbar)/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' && exit 0; sleep 1; done; exit 1`);
	await home();
	await exec(`for i in $(seq 90); do ${android}dumpsys activity activities | grep topResumedActivity | grep -Fq '${homePackage}/' && exit 0; sleep 1; done; exit 1`);
	await homeReady();
	console.log('Actual navigation-bar Home click returned to the stock launcher');
	await writeFile('/tmp/android-startup-restored.png', await encodePNG(await display.screenshot()));
	await writeFile('/tmp/android-startup-timing.json', JSON.stringify({ readyMs, settingsClickMs, pointerHttps200: true, checkpointBytes: boot.startup.bytes }, null, 2));
	console.log('Android HTTPS 200 and native Settings/Home clicks passed after HTTP checkpoint restore');
} finally { await display?.close(); await vm.stop(); }
