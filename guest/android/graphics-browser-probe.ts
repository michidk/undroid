// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Real Android graphics verification and opt-in interaction benchmark.
import { createDirectDisplay } from '../../pages/direct-display.ts';
import { parseThreadCounters, threadCounterDelta, threadCounterCommand } from './performance-diagnostics.ts';
import { benchmarkAndroidBrowser } from './browser-benchmark.ts';
import { androidPerformance, performanceRuntime, compileAndroidApps } from './performance.ts';
import { applyCompiledData, exportCompiledData, saveCompiledData, loadCompiledData } from './compiled-data.ts';
import { clickAndroidHome } from './home-input.ts';
import { prepareAndroidInteraction, resolveAndroidHome } from './interaction.ts';
import { inspectAndroidGraphics } from './graphics-verification.ts';
import { parseBootAssets, verifySeed } from '../../pages/boot-assets.ts';
import { installLocalApk, openInstalledApp } from './apk.ts';
import { installBrowserApk } from './browser-apk.ts';
import { exportBrowserSeed } from './browser-seed.ts';
import { parseNetworkSettings } from '../../pages/network.ts';
import type { KernelHandle } from '../../js/web.ts';

const state: { stage: string; started: number; log: string; command?: { line: string; started: number }; error?: string; guest?: Awaited<ReturnType<typeof inspectAndroidGraphics>>; exit?: Pick<Awaited<KernelHandle['exited']>, 'code' | 'kind' | 'reason'>; vm?: KernelHandle; desktop?: Awaited<ReturnType<typeof createDirectDisplay>>; exec?: (command: string, input?: Uint8Array) => Promise<string>; android?: string } = {
	stage: 'starting', started: performance.now(), log: '',
};
Object.assign(window, { androidGraphicsProbe: state });
const status = document.querySelector('p')!;
const container = document.querySelector<HTMLElement>('#display')!;
const parameters = new URLSearchParams(location.search);
const config = androidPerformance(parameters);
let navigation: object | undefined;
const trials = Number(parameters.get('trials') ?? '0');
if (!Number.isInteger(trials) || trials < 0 || trials > 10) throw new Error('Use 0–10 benchmark trials');
let startupReadyMs: number | undefined;
let compiledVerification: string[] | undefined;
let benchmark: Awaited<ReturnType<typeof benchmarkAndroidBrowser>> | undefined;
const profiling = new URLSearchParams(location.search).get('profile') === '1';
let beforeCounters: ReturnType<typeof parseThreadCounters> | undefined;
let beforeProfile: Awaited<ReturnType<KernelHandle['profile']>>;
let beforeStats: ReturnType<KernelHandle['stats']> | undefined;
let interactionStarted = 0;
let performanceReport: object | undefined;
let animationFrame = 0;
let previousFrame = 0;
const frameIntervals: number[] = [];
let longTasks = { count: 0, totalMs: 0, maxMs: 0 };
const sampleFrame = (time: number) => {
	if (previousFrame) { frameIntervals.push(time - previousFrame); if (frameIntervals.length > 1024) frameIntervals.shift(); }
	previousFrame = time;
	animationFrame = requestAnimationFrame(sampleFrame);
};
const observer = profiling && PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => {
	for (const entry of list.getEntries()) { longTasks.count++; longTasks.totalMs += entry.duration; longTasks.maxMs = Math.max(longTasks.maxMs, entry.duration); }
}) : undefined;
if (profiling) { animationFrame = requestAnimationFrame(sampleFrame); observer?.observe({ type: 'longtask' }); }
let beforeTransport: { frames: number; pointerEvents: number; keyEvents: number } | undefined;
const collectPerformance = async () => {
	if (!profiling || !beforeCounters || !state.exec || !state.vm) return;
	const counters = await state.exec(threadCounterCommand);
	const profile = await state.vm.profile();
	const files = profile?.files.map(file => ({ path: file.path, insnSamples: file.insnSamples - (beforeProfile?.files.find(previous => previous.path === file.path)?.insnSamples ?? 0) }))
		.filter(file => file.insnSamples > 0).sort((a, b) => b.insnSamples - a.insnSamples).slice(0, 20);
	const frames = [...frameIntervals].sort((a, b) => a - b);
	performanceReport = { browser: { samples: frames.length, medianFrameIntervalMs: frames[Math.floor(frames.length / 2)], p95FrameIntervalMs: frames[Math.floor(frames.length * .95)], longTasks }, beforeTransport, afterTransport: state.desktop?.stats, intervalMs: performance.now() - interactionStarted, beforeStats, afterStats: state.vm.stats(),
		threads: threadCounterDelta(beforeCounters, parseThreadCounters(counters)),
		pressure: counters.split('\n').filter(line => !line.startsWith('/proc/')).join('\n'),
		timeSampling: profile?.timeSampling, instructionFiles: files,
		note: 'Diagnostic run; thread census and readiness dumps add guest work. Instruction share is not CPU-time share.' };
	beforeCounters = undefined;
};
const reporting = new URLSearchParams(location.search).get('report') === '1';
const publish = (value: object) => reporting ? fetch('/__android_graphics_report', {
	method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
}).then(() => {}).catch(() => {}) : Promise.resolve();
const note = (stage: string) => {
	state.stage = stage; status.textContent = stage;
	void publish({ stage, elapsedMs: performance.now() - state.started });
};
const heartbeat = reporting ? setInterval(() => {
	void publish({ stage: state.stage, elapsedMs: performance.now() - state.started,
		gpu: state.vm?.gl?.stats.gpu, command: state.command, guest: state.guest, log: state.log.slice(-8000) });
}, 30000) : undefined;
const signal = AbortSignal.timeout(1800000);
const graphics = new URLSearchParams(location.search).get('graphics') ?? 'gbm';
if (graphics !== 'gbm') throw new Error('Unknown graphics experiment');
const base = new URL('/', location.href);
const asset = (path: string) => new URL(path, base).href;
const capture = async (name: 'before' | 'after') => {
    const canvas = state.desktop?.canvas;
    if (!reporting || !canvas) return;
    const picture = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (picture) await fetch(`/__android_graphics_capture?name=${name}`, { method: 'POST', body: picture }).catch(() => {});
};
try {
	const sdk: typeof import('../../js/web.ts') = await import(/* @vite-ignore */ asset('runtime/web.mjs'));
	const boot = parseBootAssets(await (await fetch(asset('android/boot.json'))).json());
	const network = parseNetworkSettings('wisp', parameters.get('wisp') ?? '', true);
	if (network.mode !== 'wisp') throw new Error('Browser verification requires WISP');
	const consoleDecoder = new TextDecoder();
	const vm = state.vm = await sdk.createKernel({
		kernel: asset('runtime/unkernel.wasm'), worker: true, memoryMiB: 2048, memoryFallbackMiB: [], cpus: config.cpus,
		net: { kind: 'net', backend: { kind: 'wisp', servers: network.servers } },
		gl: { eager: true }, profile: profiling ? { hz: 0, insns: 1000000 } : undefined, gpu: true, display: { width: config.width, height: config.height }, signal,
		disks: ['system'].map(name => ({ kind: 'http', url: asset(`android/${name}.erofs`), readOnly: true })),
		cmdline: 'console=hvc0 rdinit=/init loglevel=7 printk.devkmsg=on androidboot.hardware=virtio kwinput.touch=1 -- androidboot.selinux=permissive androidboot.serialno=unkernel',
		onOutput: bytes => { state.log = (state.log + consoleDecoder.decode(bytes, { stream: true })).slice(-60000); },
		log: line => { state.log = (state.log + line + '\n').slice(-60000); },
	});
	void vm.exited.then(({ code, kind, reason }) => { state.exit = { code, kind, reason }; });
	const exec = async (command: string, input?: Uint8Array) => {
		state.command = { line: command.trim().split('\n')[0]?.slice(0, 200) ?? '', started: performance.now() };
		await publish({ stage: state.stage, command: state.command, gpu: vm.gl?.stats.gpu, guest: state.guest, log: state.log.slice(-8000) });
		const result = await vm.exec('/bin/sh', ['-ec', command], { input, signal, env: { ANDROID_DISK_FORMAT: 'erofs' } });
		state.command = undefined;
		if (result.exitCode) throw new Error(result.stderr || result.stdout || command);
		return result.stdout;
	};
	const waitForChangedFrame = async (before: Uint8ClampedArray, message: string) => {
		for (let i = 0; ; i++) {
			const pixels = (await vm.readFrame())?.data;
			let changed = 0;
			if (pixels) for (let p = 0; p < pixels.length; p += 4) if (pixels[p] !== before[p] || pixels[p + 1] !== before[p + 1] || pixels[p + 2] !== before[p + 2]) changed++;
			if (changed >= 10000) return;
			if (i >= 60) throw new Error(message);
			await new Promise(resolve => setTimeout(resolve, 500));
		}
	};
	if (vm.stats().cpus !== config.cpus) throw new Error('Requested guest CPU count did not start');
	if ((await exec('cat /sys/devices/system/cpu/online')).trim() !== (config.cpus === 1 ? '0' : `0-${config.cpus - 1}`)) throw new Error('Guest CPUs are not online');
	note(`Configuring Mesa ${graphics} against browser WebGL`);
	await vm.gl?.ready;
	const runtime = performanceRuntime(await (await fetch(asset('android/runtime.sh'))).text(), config);
	await exec(runtime);
	await exec('mkdir -p /android/system/app/BrowserHome; cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', new Uint8Array(await (await fetch(asset('android/home.apk'))).arrayBuffer()));
	if (boot.seed) {
		const data = new Uint8Array(await (await fetch(asset('android/data.tar.gz'))).arrayBuffer());
		await verifySeed(data, boot.seed);
		await exec('tar -xzf - -C /android/data', data);
	}
	if (parameters.get('compiled') === '1') {
		const manifest: unknown = await (await fetch(asset('__compiled/seed.json'))).json();
		if (!manifest || typeof manifest !== 'object' || !('identity' in manifest) || manifest.identity !== boot.identity) throw new Error('Compiled app data belongs to another build');
		const parsed = parseBootAssets({ version: 2, identity: boot.identity, maxCpus: boot.maxCpus, seed: manifest });
		if (!parsed.seed) throw new Error('Invalid compiled-data manifest');
		const data = new Uint8Array(await (await fetch(asset('__compiled/data.tar.gz'))).arrayBuffer());
		await verifySeed(data, parsed.seed);
		await saveCompiledData(boot.identity, new Blob([data]));
		const cached = await loadCompiledData(boot.identity);
		if (!cached) throw new Error('Compiled app cache did not survive its storage round trip');
		await applyCompiledData(vm, cached, signal);
	}
	if (!vm.gl?.gpu) throw new Error('WebGL virtual GPU is unavailable');
	Object.assign(state, { exec });
	const desktop = state.desktop = createDirectDisplay(vm, container, config.width, config.height);
	await exec('cat > /tmp/start-android', new Uint8Array(await (await fetch(asset('android/start-init.sh'))).arrayBuffer()));
	await exec('setsid /bin/unshare -m -p -f --mount-proc=/android/proc /bin/sh /tmp/start-android </dev/null >/tmp/android-init.log 2>&1 & echo $! > /tmp/android-init-parent');
	note(`Booting Android with Mesa ${graphics}`);
	const parent = (await exec('cat /tmp/android-init-parent')).trim();
	if (!/^[1-9][0-9]*$/.test(parent)) throw new Error('Invalid init parent');
	await exec(`for i in $(seq 600); do for child in $(cat /proc/${parent}/task/${parent}/children); do
if [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed)" = 1 ]; then exit 0; fi; break; done; sleep 1; done; exit 1`);
	const namespace = (await exec(`cat /proc/${parent}/task/${parent}/children`)).trim().split(/\s+/)[0];
	if (!namespace || !/^[1-9][0-9]*$/.test(namespace)) throw new Error('Invalid Android namespace');
	const android = state.android = `nsenter -t ${namespace} -m -p /system/bin/`;
	// Match the normal site's cold boot: the seed need not have this launcher
	// or three-button navigation configured, unlike a prepared checkpoint.
	await exec(`for setting in window_animation_scale transition_animation_scale animator_duration_scale; do ${android}cmd settings put global \"$setting\" 0; done
${android}cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
${android}cmd settings put secure navigation_mode 0
${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	const guest = state.guest = await inspectAndroidGraphics(command => exec(command), android);
	const homeComponent = await resolveAndroidHome({ exec, android });
	const homePackage = homeComponent.split('/')[0]!;
	for (let i = 0; ; i++) {
		const scanout = vm.gl?.gpu?.scanout;
		if (scanout && scanout.width === config.width && scanout.height === config.height && desktop.stats.frames) {
			const pixels = desktop.canvas.getContext('2d')?.getImageData(0, 0, config.width, config.height).data;
			let visible = 0;
			if (pixels) for (let p = 0; p < pixels.length; p += 4) if (pixels[p]! > 16 || pixels[p + 1]! > 16 || pixels[p + 2]! > 16) visible++;
			if (visible >= 5000) break;
		}
		if (i >= 120) throw new Error('Android booted without presenting a full GPU frame');
		await new Promise(resolve => setTimeout(resolve, 500));
	}
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors) throw new Error('Host GPU reported rendering errors');
	if (profiling) {
		beforeCounters = parseThreadCounters(await exec(threadCounterCommand));
		beforeProfile = await vm.profile();
		beforeStats = vm.stats();
		beforeTransport = { ...desktop.stats };
		frameIntervals.length = 0; previousFrame = 0;
		longTasks = { count: 0, totalMs: 0, maxMs: 0 };
		interactionStarted = performance.now();
	}
	note('Verifying Settings and navigation-bar Home input');
	const interaction = await prepareAndroidInteraction({
		exec: command => exec(command), android: `nsenter -t ${namespace} -m -p /system/bin/`,
		home: async () => {
			navigation = { display: desktop.canvas.getBoundingClientRect().toJSON(), input: await exec(`${android}dumpsys input | head -220`) };
			await publish({ stage: 'Home input diagnostics', navigation });
			await capture('before');
			if (!vm.evdev) throw new Error('Native Android input is unavailable');
			await clickAndroidHome({ evdev: vm.evdev, height: config.height, density: config.density });
		},
	});
	Object.assign(state, { guest, interaction, host: vm.gl?.status, transport: desktop.stats });
	startupReadyMs = performance.now() - state.started;
	if (parameters.get('compiled') === '1') {
		note('Verifying cached compiled apps and their export');
		if (await compileAndroidApps(command => exec(command), android)) throw new Error('Cached compiled apps unexpectedly required recompilation');
		const exported = await exportCompiledData(vm, signal);
		await saveCompiledData(boot.identity, exported);
		if (!(await loadCompiledData(boot.identity))) throw new Error('Verified compiled app export was not retained');
		compiledVerification = [];
		for (const name of ['com.android.settings', homePackage, 'com.android.systemui']) {
			const output = await exec(`${android}dumpsys package ${name}; for pid in $(${android}pidof ${name}); do ${android}cat /proc/$pid/maps; done`);
			if (!output.includes('[status=speed]') || !/r-xp [^\n]*\/data\/dalvik-cache\/arm64\/[^\n]*@classes\.dex/.test(output)) throw new Error(`Cold WebGL did not load compiled code for ${name}`);
			compiledVerification.push(name!);
		}
	}
	if (trials) benchmark = await benchmarkAndroidBrowser({ exec, android, vm, canvas: desktop.canvas, signal, trials, note });
	note('Verifying local APK installation and Android HTTPS through WISP');
	const homePixels = (await vm.readFrame())?.data.slice();
	if (!homePixels) throw new Error('Home framebuffer is unavailable before APK verification');
	const fixture = new Uint8Array(await (await fetch(asset('android/home.apk'), { signal })).arrayBuffer());
	const installed = await installLocalApk({ vm, namespace, signal }, fixture);
	if (installed !== 'dev.unkernel.home') throw new Error(`Local APK fixture installed as ${installed ?? 'an unchanged package'}`);
	const fixturePath = await exec(`${android}pm path dev.unkernel.home`);
	if (!/^package:\/data\/app\//m.test(fixturePath)) throw new Error('APK fixture did not install in Android user storage');
	await exec(`${android}logcat -c; ${android}am start -n dev.unkernel.home/.HomeActivity -a dev.unkernel.home.CHECK_NETWORK`);
	await exec(`for i in $(seq 90); do
 ${android}logcat -d -s BrowserHome:I '*:S' > /tmp/undroid-network-check
 if grep -q 'Network HTTP 200' /tmp/undroid-network-check &&
    ${android}dumpsys activity activities | grep topResumedActivity | grep -Fq 'dev.unkernel.home/' &&
    ${android}dumpsys -t 10 activity dev.unkernel.home/.HomeActivity | grep -q 'View Hierarchy:'; then exit 0; fi
 if grep -q 'Network failed:' /tmp/undroid-network-check; then cat /tmp/undroid-network-check >&2; exit 1; fi
 sleep 1
done
cat /tmp/undroid-network-check >&2; exit 1`);
	const networkLog = await exec('cat /tmp/undroid-network-check');
	await waitForChangedFrame(homePixels, 'Installed APK did not replace Home pixels');
	let linkedApp: string | undefined;
	const linkedUrl = parameters.get('apk');
	if (linkedUrl) {
		note('Downloading the linked APK and opening it in Android');
		const session = { vm, namespace, signal };
		linkedApp = await installBrowserApk({ session, source: linkedUrl, progress: note, allowGuest: parameters.get('apkBrowserRequired') !== '1' });
		const helperPixels = (await vm.readFrame())?.data.slice();
		if (!helperPixels) throw new Error('The APK download screen has no native scanout');
		if (!linkedApp || !await openInstalledApp(session, linkedApp)) throw new Error('The linked APK did not open its app');
		await waitForChangedFrame(helperPixels, 'The linked APK did not replace download-screen pixels');
		await capture('after');
	}
	// Return through the same Settings/Home check before quiescing the disposable build VM.
	await prepareAndroidInteraction({ exec, android, home: () => {
		if (!vm.evdev) throw new Error('Native Android input is unavailable');
		return clickAndroidHome({ evdev: vm.evdev, height: config.height, density: config.density });
	} });
	const finalGuest = await inspectAndroidGraphics(command => exec(command), `nsenter -t ${namespace} -m -p /system/bin/`);
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors) throw new Error('GPU errors or missed frames during interaction');
	await collectPerformance();
	if (parameters.get('exportSeed') === '1') {
		note('Exporting verified prepared Android data');
		await exportBrowserSeed(vm, namespace, boot.identity, signal);
	}
	note(`Android compositor and input verified: ${guest.compositor}`);
	await publish({ ok: true, stage: state.stage, elapsedMs: performance.now() - state.started,
		config, startupReadyMs, compiledVerification, benchmark, apk: { packageName: installed, path: fixturePath.trim(), linkedApp }, network: { https200: true, log: networkLog }, seedExported: parameters.get('exportSeed') === '1', preparedSeed: !!boot.seed, performance: performanceReport, guest: finalGuest, interaction, host: vm.gl?.status, gpu: vm.gl?.stats.gpu, transport: desktop.stats });
	if (reporting) { state.desktop?.dispose(); await vm.stop(); }
} catch (cause) {
	await capture('after');
	state.error = String(cause).slice(-16000); note('Failed: Android browser verification');
	await publish({ stage: state.stage, error: state.error, command: state.command, guest: state.guest, gpu: state.vm?.gl?.stats.gpu });
	try { await collectPerformance(); } catch (error) { performanceReport = { error: String(error) }; }
	let input: string | undefined;
	let bootLog: string | undefined;
	if (state.vm && !state.exit && !signal.aborted) {
		try {
			const result = await state.vm.exec('/bin/sh', ['-c', 'tail -120 /tmp/android-init.log; dmesg | tail -100'], { signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
			bootLog = result.stdout + result.stderr;
		} catch (error) { bootLog = String(error); }
	}
	if (state.vm && state.android && !signal.aborted) {
		try {
			const result = await state.vm.exec('/bin/sh', ['-c', `${state.android}getprop sys.boot_completed
${state.android}getprop init.svc.kwprovision
${state.android}getprop sys.user.0.ce_available
${state.android}cmd settings get global device_provisioned
${state.android}cmd settings get secure user_setup_complete
${state.android}cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.HOME || true
${state.android}pm list packages | grep -E 'launcher|trebuchet' || true
${state.android}dumpsys package com.android.launcher3 | grep -A8 'User 0:' || true
${state.android}logcat -d -b crash -t 80 || true
${state.android}cmd settings get secure navigation_mode
${state.android}cmd overlay list | grep navbar || true
${state.android}dumpsys -t 2 input || true
${state.android}dumpsys -t 2 activity activities || true
${state.android}dumpsys -t 2 window windows || true`], { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
			input = result.stdout + result.stderr;
		} catch (inspectionError) { input = String(inspectionError); }
	}
	await publish({ ok: false, stage: state.stage, error: state.error, config, startupReadyMs, compiledVerification, benchmark, navigation, performance: performanceReport, elapsedMs: performance.now() - state.started, guest: state.guest, exit: state.exit, bootLog: bootLog?.slice(-4000), log: state.log.slice(state.android ? -12000 : -36000), input: input?.slice(0, 16000), gpu: state.vm?.gl?.stats.gpu, transport: state.desktop?.stats });
	state.desktop?.dispose(); await state.vm?.stop();
} finally {
	clearInterval(heartbeat);
	cancelAnimationFrame(animationFrame);
	observer?.disconnect();
}
