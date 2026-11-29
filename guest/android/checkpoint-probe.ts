// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Capture and verify a clean Android startup checkpoint for Pages.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createKernel } from '../../js/node.ts';
import { createHeadless, encodePNG } from 'wland/headless';
import { readSeed, restoreSeed, saveSeed, seedIdentity } from './seed.ts';
import { parseBootAssets } from '../../pages/boot-assets.ts';
import { encodeAndroidCheckpoint, decodeAndroidCheckpoint } from './checkpoint.ts';
import { parseStartupArtifact } from './startup-assets.ts';

const root = resolve(import.meta.dirname, '../..');
const assets = resolve(root, 'dist-pages');
const boot = parseBootAssets(JSON.parse(await readFile(resolve(assets, 'android/boot.json'), 'utf8')));
const options = {
	kernel: resolve(assets, 'runtime/unkernel.wasm'), memoryMiB: 2048, cpus: 1,
	cmdline: 'console=hvc0 rdinit=/init loglevel=3 androidboot.hardware=waydroid androidboot.selinux=permissive androidboot.serialno=unkernel',
	gpu: true, display: { width: 360, height: 640 },
	...(process.env.ANDROID_WISP ? { net: { kind: 'net' as const, backend: { kind: 'wisp' as const, servers: process.env.ANDROID_WISP } } } : {}),
	disks: ['system', 'vendor'].map(name => ({ kind: 'file' as const, path: resolve(assets, `android/${name}.erofs`), readOnly: true })),
};
const captureSource = process.env.ANDROID_CAPTURE_SOURCE;
let initialSnapshot: Awaited<ReturnType<typeof decodeAndroidCheckpoint>> | undefined;
if (captureSource) {
	const source = parseStartupArtifact(JSON.parse(await readFile(resolve(dirname(captureSource), 'startup.json'), 'utf8')));
	if (source.identity !== boot.identity || source.codec !== 'gzip' || source.cpus !== 1 || source.network !== !!process.env.ANDROID_WISP) throw new Error('Capture source does not match this Android build and configuration');
	const data = new Uint8Array(await readFile(captureSource));
	if (data.length !== source.bytes || createHash('sha256').update(data).digest('hex') !== source.sha256) throw new Error('Capture source checksum mismatch');
	initialSnapshot = await decodeAndroidCheckpoint(new Blob([data]));
}
let vm = await createKernel({ ...options, restore: initialSnapshot });
let desktop: Awaited<ReturnType<typeof createHeadless>> | undefined;
let namespaceChild: string | undefined;
let exportedSeed = false;
let homeDrawn = false;
const started = performance.now();
const note = (message: string) => console.log(`${((performance.now() - started) / 1000).toFixed(1)}s ${message}`);
const displayTicker = setInterval(() => {
	if (desktop?.windows().length) void encodePNG(desktop.screenshot()).then(data => writeFile('/tmp/android-checkpoint-live.png', data)).catch(() => {});
}, 10000);
const visiblePixels = () => {
	if (!desktop?.windows().length) return 0;
	const pixels = desktop.screenshot();
	let visible = 0;
	for (let i = 0; i < pixels.data.length; i += 4) if (pixels.data[i]! + pixels.data[i + 1]! + pixels.data[i + 2]! > 36) visible++;
	return visible;
};
const waitForPixels = async () => {
	for (let i = 0; i < 240; i++) {
		if (visiblePixels() >= 5000) return;
		await exec('sleep 1');
	}
	throw new Error('Android display did not draw visible content');
};
const exec = async (command: string, input?: Uint8Array) => {
	const result = await vm.exec('/bin/sh', ['-ec', command], { input, env: { ANDROID_DISK_FORMAT: 'erofs' }, signal: AbortSignal.timeout(450000) });
	if (result.exitCode) throw new Error(result.stderr || result.stdout || `Guest command failed: ${command}`);
	return result.stdout;
};
const exportSeed = async () => {
	if (process.env.ANDROID_EXPORT_SEED !== '1' || !namespaceChild || !homeDrawn || exportedSeed) return;
	const directory = resolve(root, 'vendor/android/web');
	const identity = await seedIdentity(resolve(assets, 'android'), options.kernel, resolve(directory, 'images.json'));
	const manifest = await saveSeed(vm, ['-t', namespaceChild, '-m', '-p'], directory, identity);
	exportedSeed = true;
	note(`Exported prepared data: ${JSON.stringify(manifest)}`);
};
try {
	if (!initialSnapshot) {
		await exec(await readFile(resolve(assets, 'android/runtime.sh'), 'utf8'));
		await exec('cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', await readFile(resolve(assets, 'android/home.apk')));
		if (process.env.ANDROID_DATA_SEED) {
			const identity = await seedIdentity(resolve(assets, 'android'), options.kernel, resolve(root, 'vendor/android/web/images.json'));
			const seed = await readSeed(process.env.ANDROID_DATA_SEED, identity);
			await restoreSeed(vm, seed.data);
			note('Loaded prepared data');
		}
	}
	const listener = vm.vsock!.listen(1023);
	desktop = await createHeadless({ link: listener, width: 360, height: 640 });
	if (!initialSnapshot) {
		await exec('mkdir -p /android/run/wayland; chmod 777 /android/run/wayland; cat >/android/system/bin/unkernel-wlandr; chmod 755 /android/system/bin/unkernel-wlandr', await readFile(resolve(assets, 'android/wlandr')));
		await exec('XDG_RUNTIME_DIR=/android/run/wayland setsid /android/system/bin/unkernel-wlandr --link vsock:2:1023 --buffers copy --display wayland-0 --xwayland off --profile session </dev/null >/tmp/relay.log 2>&1 &', undefined);
		await exec('for i in $(seq 100); do [ ! -S /android/run/wayland/wayland-0 ] || { chmod 777 /android/run/wayland/wayland-0; exit 0; }; sleep .1; done; cat /tmp/relay.log >&2; exit 1');
		await exec('cat >/tmp/start-android; chmod +x /tmp/start-android', await readFile(resolve(assets, 'android/start-init.sh')));
		await exec('XDG_RUNTIME_DIR=/run/wayland WAYLAND_DISPLAY=wayland-0 setsid /bin/unshare -m -p -f --mount-proc=/android/proc /bin/sh /tmp/start-android </dev/null >/tmp/android-init.log 2>&1 & echo $! > /tmp/android-init-parent; cat /tmp/android-init-parent');
	}
	const parent = (await exec('cat /tmp/android-init-parent')).trim();
	note(`Android init parent ${parent}`);
	const child = (await exec(`for i in $(seq 400); do for child in $(cat /proc/${parent}/task/${parent}/children 2>/dev/null); do if [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed 2>/dev/null)" = 1 ]; then echo "$child"; exit 0; fi; break; done; sleep 1; done; tail -50 /tmp/android-init.log >&2; exit 1`)).trim();
	namespaceChild = child;
	if (initialSnapshot) await exec(`nsenter -t ${child} -m -p /system/bin/setprop ctl.start lmkd`);
	note(`Boot complete, namespace ${child}, windows ${desktop.windows().length}`);
	note('Selecting three-button navigation and stock Home');
	await exec(`nsenter -t ${child} -m -p /system/bin/cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton; nsenter -t ${child} -m -p /system/bin/cmd settings put secure navigation_mode 0`);
	await exec(`if ! nsenter -t ${child} -m -p /system/bin/cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME | grep -q '^com.android.launcher3/'; then nsenter -t ${child} -m -p /system/bin/cmd package set-home-activity --user 0 com.android.launcher3/.uioverrides.QuickstepLauncher; fi`);

	note('Launching stock Home');
	await exec(`nsenter -t ${child} -m -p /system/bin/am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	await exec(`for i in $(seq 60); do if nsenter -t ${child} -m -p /system/bin/dumpsys activity activities | grep -q 'topResumedActivity.*com.android.launcher3/'; then exit 0; fi; sleep 1; done; exit 1`);
	await waitForPixels();
	const inputReady = () => exec(`for i in $(seq 120); do nsenter -t ${child} -m -p /system/bin/dumpsys -t 10 activity com.android.launcher3/.uioverrides.QuickstepLauncher > /tmp/android-launcher-ready && grep -q 'View Hierarchy:' /tmp/android-launcher-ready && ! grep -Eq 'FloatingIconView|FloatingWidgetView' /tmp/android-launcher-ready && nsenter -t ${child} -m -p /system/bin/dumpsys window windows | sed -n '/WindowStateAnimator.*NavigationBar/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' && nsenter -t ${child} -m -p /system/bin/dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list > /tmp/android-systemui-ready && grep -q 'Dump took' /tmp/android-systemui-ready && exit 0; sleep 2; done; exit 1`);
	await inputReady();
	const coldReadyMs = performance.now() - started;
	note('Cold Home drawn and UI thread responding');
	homeDrawn = true;
	// Retain first-use Java/Skia/shader work in the clean checkpoint too.
	// A launcher-only snapshot otherwise defers this cost to the visitor's first app click.
	for (const setting of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) {
		await exec(`nsenter -t ${child} -m -p /system/bin/cmd settings put global ${setting} 0`);
	}
	let homeFrame = desktop.screenshot().data.slice();
	const settingsStarted = performance.now();
	await exec(`nsenter -t ${child} -m -p /system/bin/am start -a android.settings.SETTINGS`);
	await exec(`for i in $(seq 30); do nsenter -t ${child} -m -p /system/bin/dumpsys -t 10 activity com.android.settings | grep -q 'View Hierarchy:' && exit 0; sleep 2; done; exit 1`);
	for (let attempt = 0; ; attempt++) {
		const pixels = desktop.screenshot().data;
		let changed = 0;
		for (let i = 0; i < Math.min(pixels.length, 360 * 80 * 4); i += 4) if (pixels[i] !== homeFrame[i] || pixels[i + 1] !== homeFrame[i + 1] || pixels[i + 2] !== homeFrame[i + 2]) changed++;
		if (changed >= 10000) break;
		if (attempt >= 120) throw new Error('Settings did not replace Home while warming startup');
		await exec('sleep 1');
	}
	note(`Settings first render warmed in ${((performance.now() - settingsStarted) / 1000).toFixed(1)}s`);
	await exec(`for i in $(seq 120); do nsenter -t ${child} -m -p /system/bin/dumpsys window windows | sed -n '/WindowStateAnimator.*NavigationBar/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' && nsenter -t ${child} -m -p /system/bin/dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list > /tmp/android-systemui-ready && grep -q 'Dump took' /tmp/android-systemui-ready && exit 0; sleep 2; done; exit 1`);
	await exec(`nsenter -t ${child} -m -p /system/bin/input tap 180 616`);
	await exec(`for i in $(seq 60); do if nsenter -t ${child} -m -p /system/bin/dumpsys activity activities | grep -q 'topResumedActivity.*com.android.launcher3/'; then exit 0; fi; sleep 1; done; exit 1`);
	await inputReady();
	await exec(`nsenter -t ${child} -m -p /system/bin/dumpsys window windows | sed -n '/WindowStateAnimator.*com.android.launcher3/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN'`);
	await waitForPixels();
	// Wallpaper and widgets can finish loading after the first Home frame.
	// Compare restores against this completed Home, not the early boot frame.
	homeFrame = desktop.screenshot().data.slice();
	note('Android navigation-bar Home tap returned to the drawn stock launcher');

	// Closing lmkd's PSI trigger descriptors destroys the non-parkable psimon kthread.
	await exec(`nsenter -t ${child} -m -p /system/bin/setprop ctl.stop lmkd; for i in $(seq 30); do if ! ps -ef | grep -q '[p]simon'; then exit 0; fi; sleep 1; done; ps -ef >&2; exit 1`);
	note(`Capturing snapshot with ${desktop.windows().length} windows`);
	let snapshot;
	try {
		snapshot = await vm.snapshot({ dropCaches: true });
	} finally {
		await exportSeed();
	}
	note(`Captured ${(snapshot.memory.byteLength - (snapshot.freeBytes ?? 0)) / 1048576} MiB used`);
	desktop.dispose(); desktop = undefined; listener.close();
	await vm.stop();
	const encodeStarted = performance.now();
	const blob = await encodeAndroidCheckpoint(snapshot);
	note(`Serialized checkpoint ${(blob.size / 1048576).toFixed(1)} MiB in ${((performance.now() - encodeStarted) / 1000).toFixed(1)}s`);
	const restoreStarted = performance.now();
	snapshot = await decodeAndroidCheckpoint(blob);
	vm = await createKernel({ ...options, restore: snapshot });
	await exec(`nsenter -t ${child} -m -p /system/bin/setprop ctl.start lmkd`);
	const restoredListener = vm.vsock!.listen(1023);
	desktop = await createHeadless({ link: restoredListener, width: 360, height: 640 });
	for (let i = 0; i < 30 && !desktop.windows().length; i++) await exec('sleep 1');
	await waitForPixels();
	await inputReady();
	const restoredReadyMs = performance.now() - restoreStarted;
	note(`Restored Home responding in ${(restoredReadyMs / 1000).toFixed(1)}s, including decompression`);
	if (process.env.ANDROID_WISP) {
		await exec(`nsenter -t ${child} -m -p /system/bin/am start -n dev.unkernel.home/.HomeActivity -a dev.unkernel.home.CHECK_NETWORK`);
		await exec(`for i in $(seq 60); do\nnsenter -t ${child} -m -p /system/bin/logcat -d -s BrowserHome:I '*:S' | grep -q 'Network HTTP 200' && exit 0\nsleep 1\ndone\nexit 1`);
		note('Restored Android HTTPS through WISP: HTTP 200');
	}
	await exec(`nsenter -t ${child} -m -p /system/bin/am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	await inputReady();
	for (let attempt = 0; ; attempt++) {
		const pixels = desktop.screenshot().data;
		let matching = 0;
		for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === homeFrame[i] && pixels[i + 1] === homeFrame[i + 1] && pixels[i + 2] === homeFrame[i + 2]) matching++;
		if (matching > pixels.length / 4 * 0.8) break;
		if (attempt >= 90) throw new Error('Restored Home did not redraw before Settings input check');
		await exec('sleep 1');
	}
	await exec(`nsenter -t ${child} -m -p /system/bin/am start -n dev.unkernel.home/.HomeActivity; nsenter -t ${child} -m -p /system/bin/dumpsys -t 30 activity dev.unkernel.home/.HomeActivity | grep -q 'View Hierarchy:'; sleep 2`);
	const toolsFrame = desktop.screenshot().data.slice();
	const settingsClickStarted = performance.now();
	desktop.pointerMove(180, 199); desktop.click(180, 200);
	for (let attempt = 0; ; attempt++) {
		const pixels = desktop.screenshot().data;
		let changed = 0;
		for (let i = 0; i < Math.min(pixels.length, 360 * 80 * 4); i += 4) if (pixels[i] !== toolsFrame[i] || pixels[i + 1] !== toolsFrame[i + 1] || pixels[i + 2] !== toolsFrame[i + 2]) changed++;
		if (changed >= 10000) break;
		if (attempt >= 90) throw new Error('Restored Settings pointer click did not change the display');
		await exec('sleep 1');
	}
	const settingsClickMs = performance.now() - settingsClickStarted;
	await exec(`nsenter -t ${child} -m -p /system/bin/dumpsys activity activities | grep -q 'topResumedActivity.*com.android.settings/'`);
	await exec(`nsenter -t ${child} -m -p /system/bin/dumpsys -t 120 activity top | grep -q 'View Hierarchy:'`);
	note(`Restored Settings Wayland click drew in ${(settingsClickMs / 1000).toFixed(1)}s`);
	await writeFile('/tmp/android-checkpoint-timing.json', JSON.stringify({ coldReadyMs, restoredReadyMs, settingsClickMs, checkpointBytes: blob.size, wisp: !!process.env.ANDROID_WISP }, null, 2));
	const state = await exec(`nsenter -t ${child} -m -p /system/bin/getprop sys.boot_completed; cat /tmp/relay.log; ps -ef | head -15`);
	note(`Restored ${desktop.windows().length} windows; ${state}`);
	if (!desktop.windows().length) throw new Error('No Android window reconnected after restore');
	const pixels = desktop.screenshot();
	const visible = visiblePixels();
	if (visible < 5000) throw new Error('Restored Android window did not draw visible content');
	await writeFile('/tmp/android-checkpoint-restored.png', await encodePNG(pixels));
	note(`Restored screenshot ${pixels.width}x${pixels.height}, ${visible} visible pixels`);
	if (process.env.ANDROID_EXPORT_CHECKPOINT) {
		const directory = resolve(process.env.ANDROID_EXPORT_CHECKPOINT);
		const data = new Uint8Array(await blob.arrayBuffer());
		await mkdir(directory, { recursive: true });
		await writeFile(resolve(directory, 'startup.gz'), data);
		await writeFile(resolve(directory, 'startup.json'), JSON.stringify({
			version: 1, codec: 'gzip', identity: boot.identity, cpus: 1, network: !!process.env.ANDROID_WISP,
			diskBytes: await Promise.all(options.disks.map(disk => stat(disk.path).then(value => value.size))),
			bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
		}, null, 2));
		note(`Exported verified startup to ${directory}`);
	}

} finally {
	clearInterval(displayTicker);
	try {
		await exportSeed();
	} finally {
		desktop?.dispose();
		await vm.stop();
	}
}
