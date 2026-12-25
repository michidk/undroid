// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { loadCompiledData, saveCompiledData, clearCompiledData, exportCompiledData, applyCompiledData } from '../guest/android/compiled-data';
import { browserLaunchSettings, launchSettingsKey, parseLaunchSettings } from './launch-settings';
import { showSessionScreen } from './session-screen';
import { createDisplayReadiness } from './display-readiness.ts';
import { inspectAndroidGraphics } from '../guest/android/graphics-verification.ts';
import { createDiagnostics } from './diagnostics';
import { bindDeviceSettings } from './device-settings';
import { readApkLaunch, readLaunchTarget } from './apk-launch';
import type { ApkLaunch } from './apk-launch';
import { sessionLink } from './session-link';
import { downloadBrowserApk, installBrowserApk } from '../guest/android/browser-apk.ts';
import { mountUI } from './ui';
import { setBootProgress } from './progress';
import { createDirectDisplay } from './direct-display.ts';
import { androidDisplayOptions, androidPerformance, performanceKey, performanceRuntime, compileAndroidApps, packagedPerformanceMatches } from '../guest/android/performance.ts';
import { clickAndroidHome } from '../guest/android/home-input.ts';
import { prepareAndroidInteraction, resolveAndroidHome } from '../guest/android/interaction.ts';
import { BootEta } from './boot-eta.ts';
import type { BootPhase, BootRoute } from './boot-eta.ts';
import { browserGraphics, softwareWebgl } from './graphics.ts';
import type { KernelHandle } from '../js/web.ts';
import { bindStartupDisks, fetchStartupCheckpoint } from '../guest/android/startup.ts';
import { parseBootAssets, verifySeed } from './boot-assets.ts';
import { clearAllAndroidCheckpoints, clearAndroidCheckpoint, loadAndroidCheckpoint, saveAndroidCheckpoint } from '../guest/android/checkpoint.ts';
import { DEFAULT_RELAYS, parseNetworkSettings, readNetworkSettings, networkSearch } from './network.ts';
import type { NetworkSettings } from './network.ts';
import { pruneAndroidAssets } from './asset-cache.ts';
import { apkUrl } from '../guest/android/apk-url';
import { bundledApks, verifiedBundledApp, FDROID, installLocalApk, openInstalledApp, openAndroidApps } from '../guest/android/apk.ts';
import type { ApkSession } from '../guest/android/apk.ts';

const diagnostics = createDiagnostics();
diagnostics.info('page loaded', { revision: 'setup-flow-v1', userAgent: navigator.userAgent, isolated: crossOriginIsolated, secure: isSecureContext, visibility: document.visibilityState });
window.addEventListener('error', event => diagnostics.error('uncaught JavaScript error', event.error ?? event.message));
window.addEventListener('unhandledrejection', event => diagnostics.error('unhandled promise rejection', event.reason));
document.addEventListener('visibilitychange', () => diagnostics.info('page visibility', document.visibilityState));
mountUI();
const deviceSettings = bindDeviceSettings(diagnostics);

function element<T extends HTMLElement>(id: string, ctor: { new(...args: never[]): T }): T {
	const value = document.getElementById(id);
	if (!(value instanceof ctor)) throw new Error(`Missing element: ${id}`);
	return value;
}
const rememberedSetup = browserLaunchSettings();
const graphicsMode = element('graphics-mode', HTMLSelectElement);
const graphicsMessage = element('graphics-message', HTMLParagraphElement);
graphicsMode.value = rememberedSetup.graphics;
const cpuMode = element('cpu-mode', HTMLSelectElement);
const displayMode = element('display-mode', HTMLSelectElement);
const compileMode = element('compile-mode', HTMLSelectElement);
const memoryMode = element('memory-mode', HTMLSelectElement);
const performanceMessage = element('performance-message', HTMLParagraphElement);
const displaySize = element('display-size', HTMLOutputElement);
for (const [control, name, fallback] of [[cpuMode, 'cpus', rememberedSetup.cpus], [displayMode, 'display', rememberedSetup.display], [compileMode, 'compile', rememberedSetup.compile], [memoryMode, 'memory', rememberedSetup.memory ?? 'normal']] as const) {
	control.value = fallback;
	control.addEventListener('change', () => {
		const url = new URL(location.href);
		url.searchParams.set(name, control.value);
		displaySize.value = androidDisplayOptions.find(option => option.id === displayMode.value)?.label.split(' · ')[0] ?? 'Select a display';
		history.replaceState(null, '', url);
		performanceMessage.textContent = 'Changing settings initializes Android again. App preparation can take tens of minutes; use at least 2 cores. Stop discards app changes.';
	});
}
displaySize.value = androidDisplayOptions.find(option => option.id === displayMode.value)?.label.split(' · ')[0] ?? 'Select a display';
const start = element('start', HTMLButtonElement);
const launch = element('launch', HTMLButtonElement);
const configureSession = element('configure-session', HTMLButtonElement);
const launchError = element('launch-error', HTMLParagraphElement);
const launchTarget = element('launch-target', HTMLSelectElement);
const launchApkUrl = element('launch-apk-url', HTMLInputElement);
const copyConfig = element('copy-config', HTMLButtonElement);
const configLinkMessage = element('config-link-message', HTMLParagraphElement);
const stop = element('stop', HTMLButtonElement);
const status = element('status', HTMLSpanElement);
const error = element('error', HTMLParagraphElement);
const light = element('light', HTMLSpanElement);
const screen = element('display', HTMLDivElement);
const placeholder = element('placeholder', HTMLParagraphElement);
const idlePlaceholder = placeholder.innerHTML;
const progress = element('progress', HTMLSpanElement);
const phases = element('boot-phases', HTMLOListElement);
const startupProgress = element('startup-progress', HTMLDivElement);
const phaseNames = ['Browser', 'Linux', 'Display', 'Android', 'Launcher', 'Save startup'];
let activeEta: BootEta | undefined;
function timingStorage(): Storage | undefined { try { return localStorage; } catch { return undefined; } }
const downloadDetail = element('download-detail', HTMLSpanElement);
const reportButton = element('report', HTMLButtonElement);
const apkFile = element('apk-file', HTMLInputElement);
const apkForm = element('apk-form', HTMLFormElement);
const apkAddress = element('apk-url', HTMLInputElement);
const apkMessage = element('apk-message', HTMLParagraphElement);
const fdroid = element('fdroid', HTMLButtonElement);
const appsButton = element('android-apps', HTMLButtonElement);
const shareApk = element('share-apk', HTMLButtonElement);
let apkSession: ApkSession | undefined;
let installing = false;
const initialApkLaunch = (() => {
	try {
		const request = readApkLaunch(new URLSearchParams(location.search));
		if (request.mode === 'app') {
			apkAddress.value = request.url;
			apkMessage.textContent = 'Starting Android for the linked app.';
		}
		return request;
	} catch (cause) {
		launchError.textContent = cause instanceof Error ? cause.message : String(cause);
		launchError.hidden = false;
		return { mode: 'desktop' } as const;
	}
})();
async function installApp(source: File | string, { direct = false, onProgress, download, onDisplayed }: { direct?: boolean; onDisplayed?: () => void; onProgress?: (label: string) => void; download?: Promise<File | undefined> } = {}): Promise<boolean> {
	const session = apkSession;
	if (!session || installing) return false;
	installing = true;
	controls();
	try {
		apkMessage.classList.remove('invalid');
		const progress = (label: string) => { if (!session.signal.aborted) { apkMessage.textContent = label; onProgress?.(label); } };
		let name: string | undefined;
		diagnostics.info('APK installation started', { source: typeof source === 'string' ? 'URL' : 'upload', bytes: typeof source === 'string' ? undefined : source.size });
		if (typeof source === 'string') {
			if (direct) name = await verifiedBundledApp(session, source);
			name ??= await installBrowserApk({ session, source, download, progress, allowGuest: networkSettings.mode === 'wisp' });
		} else {
			if (!/\.apk$/i.test(source.name)) throw new Error('Choose a file with the .apk extension.');
			progress(`Installing ${source.name} in Android…`);
			name = await installLocalApk(session, new Uint8Array(await source.arrayBuffer()));
		}
		session.signal.throwIfAborted();
		progress('Opening the app. Respond to permission requests inside Android if prompted.');
		const opened = name ? await openInstalledApp(session, name, onDisplayed) : false;
		if (direct && !opened) throw new Error('The APK was installed, but it has no launchable app activity.');
		apkMessage.textContent = opened ? `Opened ${name}.` : 'APK installed. Open Show Android apps to choose an app with a launcher entry.';
		if (!opened) await openAndroidApps(session);
		return opened;
	} catch (cause) {
		diagnostics.error('APK installation failed', cause);
		if (!session.signal.aborted) {
			apkMessage.classList.add('invalid');
			apkMessage.textContent = `Installation failed: ${cause instanceof Error ? cause.message : String(cause)}`;
		}
		return false;
	} finally {
		installing = false;
		apkFile.value = '';
		controls();
	}
}
apkFile.addEventListener('change', () => { const file = apkFile.files?.[0]; if (file) void installApp(file); });
apkForm.addEventListener('submit', event => {
	event.preventDefault();
	try {
		const source = apkUrl(apkAddress.value.trim());
		if (apkSession) void installApp(source);
		else { queueApk(source); apkMessage.textContent = 'APK queued. Start Android to install it automatically.'; }
	} catch (cause) { apkMessage.textContent = String(cause); }
});
fdroid.addEventListener('click', () => {
	apkAddress.value = FDROID.url;
	if (apkSession) void installApp(FDROID.url);
	else {
		queueApk(FDROID.url);
		apkMessage.textContent = `${FDROID.name} selected. It will install after Android starts.`;
		void boot();
	}
});
appsButton.addEventListener('click', () => { if (apkSession) void openAndroidApps(apkSession).catch(cause => { apkMessage.textContent = String(cause); }); });
shareApk.addEventListener('click', () => {
	void (async () => {
		try {
			const url = configuredSessionUrl({ mode: 'app', url: apkUrl(apkAddress.value.trim()) });
			await navigator.clipboard.writeText(url.href);
			apkMessage.textContent = 'App link copied. Opening it starts Android, installs this APK and opens the app.';
		} catch (cause) { apkMessage.textContent = `Could not copy app link: ${String(cause)}`; }
	})();
});
const cacheMessage = element('cache-message', HTMLParagraphElement);
const clearStartup = element('clear-startup', HTMLButtonElement);
clearStartup.addEventListener('click', () => {
	clearStartup.disabled = true;
	void Promise.all([clearAllAndroidCheckpoints(), clearCompiledData()]).then(() => {
		cacheMessage.textContent = 'Saved startup cleared. Downloaded startup and system files are kept.';
	}).catch(cause => {
		cacheMessage.textContent = `Could not clear saved startup: ${String(cause)}`;
	}).finally(() => controls());
});
const networkForm = element('network-form', HTMLFormElement);
const networkMode = element('network-mode', HTMLSelectElement);
const relays = element('relays', HTMLTextAreaElement);
const relayFields = element('relay-fields', HTMLDivElement);
const networkMessage = element('network-message', HTMLParagraphElement);
const networkBadge = element('network-badge', HTMLSpanElement);
const share = element('share', HTMLButtonElement);
const secure = location.protocol === 'https:';
const storageKey = 'unkernel-android-network-v1';
let networkConfigurationError: string | undefined;
let networkSettings: NetworkSettings = { mode: 'wisp', servers: [...DEFAULT_RELAYS] };
try {
	let saved: string | null = null;
	try { saved = localStorage.getItem(storageKey); } catch { /* Session settings still work without storage. */ }
	networkSettings = readNetworkSettings(location.search, saved, secure);
} catch (cause) {
	networkConfigurationError = cause instanceof Error ? cause.message : String(cause);
	networkMessage.textContent = networkConfigurationError;
	networkMessage.classList.add('invalid');
}
networkMode.value = networkSettings.mode;
relays.value = (networkSettings.mode === 'wisp' ? networkSettings.servers : DEFAULT_RELAYS).join('\n');
function showNetworkSettings(): void {
	relayFields.hidden = networkMode.value === 'offline';
	networkBadge.textContent = networkMode.value === 'offline' ? 'Offline' : 'WISP';
}
showNetworkSettings();
networkMode.addEventListener('change', showNetworkSettings);
function saveNetworkSettings(): URL {
	networkSettings = parseNetworkSettings(networkMode.value, relays.value, secure);
	networkConfigurationError = undefined;
	const search = networkSearch(networkSettings);
	let stored = true;
	try { localStorage.setItem(storageKey, search.toString()); } catch { stored = false; }
	const url = new URL(location.href);
	url.searchParams.delete('wisp'); url.searchParams.delete('net');
	for (const [name, value] of search) url.searchParams.append(name, value);
	history.replaceState(null, '', url);
	networkMessage.classList.remove('invalid');
	networkMessage.textContent = networkSettings.mode === 'offline' ? 'Offline. Android has no network device.' : 'WISP configured. Use “Check internet” inside Android to test connectivity.';
	if (!stored) networkMessage.textContent += ' Browser storage is unavailable; use the session link to keep these settings.';
	return url;
}
function queueApk(url: string): void {
	launchTarget.value = 'app';
	launchApkUrl.value = url;
	launchTarget.dispatchEvent(new Event('change', { bubbles: true }));
}
function configuredSessionUrl(target: ApkLaunch = readLaunchTarget(launchTarget.value, launchApkUrl.value)): URL {
	return sessionLink(new URL(location.href), {
		cpus: cpuMode.value, display: displayMode.value, graphics: graphicsMode.value, compile: compileMode.value, memory: memoryMode.value,
	}, parseNetworkSettings(networkMode.value, relays.value, secure), target);
}
copyConfig.addEventListener('click', () => {
	void (async () => {
		try {
			const url = configuredSessionUrl();
			if (!navigator.clipboard) throw new Error('Clipboard access is unavailable in this browser.');
			await navigator.clipboard.writeText(url.href);
			configLinkMessage.textContent = 'Configuration link copied.';
		} catch (cause) { configLinkMessage.textContent = cause instanceof Error ? cause.message : String(cause); }
	})();
});
function networkError(cause: unknown): void {
	networkMessage.classList.add('invalid');
	networkMessage.textContent = cause instanceof Error ? cause.message : String(cause);
}
networkForm.addEventListener('submit', event => {
	event.preventDefault();
	try { saveNetworkSettings(); } catch (cause) { networkError(cause); }
});
share.addEventListener('click', () => {
	void (async () => {
		try {
			const url = configuredSessionUrl();
			if (!navigator.clipboard) throw new Error('Clipboard access is unavailable in this browser.');
			await navigator.clipboard.writeText(url.href);
			networkMessage.textContent = 'Session link copied with the selected launch and network settings.';
		} catch (cause) { networkError(cause); }
	})();
});
const stage = element('stage', HTMLDivElement);
const fullscreen = element('fullscreen', HTMLButtonElement);
fullscreen.disabled = !document.fullscreenEnabled;
fullscreen.addEventListener('click', () => { void stage.requestFullscreen().catch(report); });
function fitFullscreen(): void {
	const frame = screen.parentElement;
	if (document.fullscreenElement === stage && frame) stage.style.setProperty('--fullscreen-scale', String(Math.min(stage.clientWidth / frame.clientWidth, stage.clientHeight / frame.clientHeight)));
}
document.addEventListener('fullscreenchange', fitFullscreen);
window.addEventListener('resize', fitFullscreen);
let startupLog = '';
let startedAt = 0;
let lastGraphics: unknown;
let guestGraphics: Awaited<ReturnType<typeof inspectAndroidGraphics>> | undefined;
let interactionTimings: Awaited<ReturnType<typeof prepareAndroidInteraction>> | undefined;
let diagnosticsTicker: ReturnType<typeof setInterval> | undefined;
let graphicsTicker: ReturnType<typeof setInterval> | undefined;
function updateGraphics(): void {
	if (!vm?.gl) return;
	const renderer = vm.gl.status;
	lastGraphics = { renderer, guest: guestGraphics, transport: displaySession?.stats, gpu: vm.gl.stats.gpu };
	const backend = renderer.webgl ?? 'Loading WebGL';
	const software = softwareWebgl(backend);
	graphicsMessage.textContent = `${software ? 'Browser software renderer' : 'Browser renderer'}: ${backend}. ${displaySession?.stats.frames ?? 0} direct scanout frames.`;
	if (renderer.losses > 0) {
		screen.inert = true;
		report(new Error('The browser lost its graphics context. Stop and restart Android to recreate its GPU resources.'));
	}
}
let lastStats: ReturnType<KernelHandle['stats']> | undefined;
let bootTimings: { stage: string; elapsedMs: number }[] = [];
// Also register on preview hosts that already supply COOP/COEP headers.
if (isSecureContext && 'serviceWorker' in navigator) {
	void navigator.serviceWorker.register(new URL('./coi-serviceworker.js', document.baseURI))
		.catch(cause => appendLog(`Download cache worker unavailable: ${String(cause)}\n`));
}
function appendLog(text: string): void { startupLog = (startupLog + text).slice(-96000); diagnostics.output(text); }
const inspectDisplay = createDisplayReadiness();
const visiblePixels = () => inspectDisplay(screen);
reportButton.addEventListener('click', () => {
	if (vm?.gl) lastGraphics = { renderer: vm.gl.status, guest: guestGraphics, transport: displaySession?.stats, gpu: vm.gl.stats.gpu };
	const url = URL.createObjectURL(new Blob([JSON.stringify({
		status: status.textContent, error: error.textContent, elapsedSeconds: Math.round((performance.now() - startedAt) / 1000),
		input: { enabled: !screen.inert, compositor: vm?.evdev?.state, preparation: interactionTimings },
		configuration: Object.fromEntries(new URLSearchParams(location.search)), graphics: lastGraphics, browser: navigator.userAgent, isolated: crossOriginIsolated, visibility: document.visibilityState, stats: lastStats, timings: bootTimings, estimate: activeEta?.view(), log: startupLog,
	}, null, 2)], { type: 'application/json' }));
	const link = document.createElement('a');
	link.href = url; link.download = 'android-startup.json'; link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
});
let vm: KernelHandle | undefined;
let displaySession: ReturnType<typeof createDirectDisplay> | undefined;
let controller: AbortController | undefined;
let busy = false;
function diagnosticState() {
	return { status: status.textContent, visibility: document.visibilityState, inputEnabled: !screen.inert,
		stats: vm?.stats() ?? lastStats, graphics: vm?.gl ? { renderer: vm.gl.status, gpu: vm.gl.stats.gpu, transport: displaySession?.stats } : lastGraphics,
		input: vm?.evdev?.state, display: displaySession?.stats,
		interaction: interactionTimings, stages: [...bootTimings] };
}
function report(cause: unknown): void {
	diagnostics.error('session error', { cause, state: diagnosticState(), guestTail: startupLog.slice(-16000) });
	error.textContent = cause instanceof Error ? cause.message : String(cause);
	error.hidden = false;
}
function controls(): void {
	start.disabled = busy || !!vm;
	launch.disabled = busy || !!vm;
	configureSession.disabled = busy || !!vm;
	for (const input of [launchTarget, launchApkUrl, copyConfig]) input.disabled = busy || !!vm;
	for (const input of document.querySelectorAll('input[name="performance-preset"]')) if (input instanceof HTMLInputElement) input.disabled = busy || !!vm;
	graphicsMode.disabled = busy || !!vm;
	for (const control of [cpuMode, displayMode, compileMode, memoryMode]) control.disabled = busy || !!vm;
	stop.disabled = !controller;
	clearStartup.disabled = busy || !!vm;
	apkFile.disabled = !apkSession || installing;
	fdroid.disabled = busy || installing;
	appsButton.disabled = !apkSession || installing;
	for (const input of apkForm.querySelectorAll('input, button')) {
		if (input instanceof HTMLInputElement || input instanceof HTMLButtonElement) input.disabled = busy || installing;
	}
	for (const input of networkForm.querySelectorAll('input, select, textarea, button')) {
		if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement || input instanceof HTMLTextAreaElement || input instanceof HTMLButtonElement) input.disabled = busy || !!vm;
	}
}
async function shutdown(): Promise<void> {
	deviceSettings.disconnect();
	diagnostics.info('session stopping', diagnosticState());
	diagnostics.flush();
	clearInterval(diagnosticsTicker); diagnosticsTicker = undefined;
	activeEta?.cancel();
	clearInterval(graphicsTicker); graphicsTicker = undefined;
	screen.inert = true;
	if (apkSession) apkMessage.textContent = 'Session stopped. Installed apps and app data were discarded.';
	apkSession = undefined;
	controller?.abort();
	controller = undefined;
	displaySession?.dispose();
	displaySession = undefined;
	const old = vm;
	vm = undefined;
	await old?.stop();
	light.classList.remove('running');
	placeholder.hidden = false;
	placeholder.innerHTML = idlePlaceholder;
	setBootProgress({ visible: false });
	controls();
}
async function checkedFetch(path: string, signal: AbortSignal): Promise<Response> {
	const response = await fetch(new URL(path, document.baseURI), { signal });
	if (!response.ok) throw new Error(`Download failed: ${path} (HTTP ${response.status})`);
	return response;
}
async function boot(): Promise<void> {
	if (busy || vm) return;
	let launchApk: string | undefined;
	let appOpened = false;
	try {
		const target = readLaunchTarget(launchTarget.value, launchApkUrl.value);
		const url = configuredSessionUrl(target);
		launchApk = target.mode === 'app' ? target.url : undefined;
		androidPerformance(url.searchParams);
		if (graphicsMode.value !== 'webgl') throw new Error('Android requires WebGL2 graphics.');
		history.replaceState(null, '', url);
		saveNetworkSettings();
	} catch (cause) {
		networkError(cause);
		launchError.textContent = cause instanceof Error ? cause.message : String(cause);
		launchError.hidden = false;
		return;
	}
	launchError.hidden = true;
	showSessionScreen('workspace');
	const network = networkSettings;
	diagnostics.begin({ graphics: graphicsMode.value, cpus: cpuMode.value, display: displayMode.value, compile: compileMode.value, memory: memoryMode.value, network: network.mode, relayCount: network.mode === 'wisp' ? network.servers.length : 0 });
	clearInterval(diagnosticsTicker);
	diagnosticsTicker = setInterval(() => diagnostics.info('session heartbeat', diagnosticState()), 10000);
	busy = true;
	screen.inert = true;
	error.hidden = true;
	error.textContent = '';
	startupLog = '';
	startedAt = performance.now();
	bootTimings = [];
	interactionTimings = undefined;
	const eta = new BootEta(timingStorage());
	activeEta = eta;
	if (launchApk) eta.invalidate();
	const visibility = () => eta.hidden(document.hidden);
	visibility();
	document.addEventListener('visibilitychange', visibility);
	lastStats = undefined;
	reportButton.hidden = false;
	placeholder.hidden = false;
	const session = new AbortController();
	controller = session;
	const signal = session.signal;
	const apkDownload = launchApk && !bundledApks.has(launchApk) ? downloadBrowserApk(launchApk, signal, label => {
		if (controller === session) apkMessage.textContent = label;
	}) : undefined;
	controls();
	startupProgress.hidden = false;
	phases.hidden = false;
	downloadDetail.textContent = '';
	let phaseLabel = '';
	const setPhase = (phase: BootPhase, label: string) => {
		if (phaseLabel !== label) eta.endTransfer();
		phaseLabel = label;
		if (bootTimings.at(-1)?.stage !== label) {
			bootTimings.push({ stage: label, elapsedMs: Math.round(performance.now() - startedAt) });
			diagnostics.info('startup stage', { phase, label });
		}
		eta.enter(phase);
		status.textContent = label;
		setBootProgress({ visible: true, value: null, max: 1, label: undefined });
		for (const [index, item] of Array.from(phases.children).entries()) {
			item.classList.toggle('complete', index < phase);
			if (index === phase) item.setAttribute('aria-current', 'step');
			else item.removeAttribute('aria-current');
		}
	};
	let displayShown = false;
	const updateProgress = () => {
		const estimate = eta.view();
		startupProgress.hidden = estimate.finished;
		for (const [index, item] of Array.from(phases.children).entries()) {
			const state = estimate.phases[index] ?? '';
			item.textContent = state === 'Done' ? `✓ ${phaseNames[index]}` : `${phaseNames[index]} · ${state}`;
			item.setAttribute('aria-label', `${phaseNames[index]}: ${state === 'Done' ? 'Complete' : state}`);
			if (estimate.finished) item.classList.add('complete');
			if (estimate.finished || estimate.cancelled) item.removeAttribute('aria-current');
		}
		lastStats = vm?.stats() ?? lastStats;
		updateGraphics();
		const seconds = Math.round((performance.now() - startedAt) / 1000);
		progress.textContent = `${Math.floor(seconds / 60)}m ${seconds % 60}s elapsed${lastStats ? ` · ${(lastStats.block.bytesRead / 1048576).toFixed(0)} MiB read from Android disks` : ''}${document.hidden ? ' · Keep this tab visible to continue startup' : ''}`;
		if (controller === session) {
			placeholder.textContent = `${status.textContent} Keep this tab visible during startup.`;
			// A small boot message is enough to uncover Android. Keep it uncovered
			// through black frames between activities; readiness is checked separately.
			if (!launchApk && !displayShown && visiblePixels() > 0) {
				displayShown = true;
				bootTimings.push({ stage: 'First Android pixels', elapsedMs: Math.round(performance.now() - startedAt) });
			}
			placeholder.hidden = displayShown;
		}
	};
	const ticker = setInterval(updateProgress, 1000);
	const timeoutMinutes = new URLSearchParams(location.search).get('compile') === 'speed' ? 60 : 20;
	const deadline = setTimeout(() => {
		report(new Error(`Android did not finish preparation within ${timeoutMinutes} minutes. Download the startup report to inspect the stalled boot.`));
		session.abort();
	}, timeoutMinutes * 60 * 1000);
	try {
		const config = androidPerformance(new URLSearchParams(location.search));
		phaseNames[4] = launchApk ? 'App' : config.compile === 'speed' ? 'Apps & launcher' : 'Launcher';
		const displayScale = Math.min(1, 360 / config.width);
		screen.style.width = `${config.width}px`; screen.style.height = `${config.height}px`;
		screen.style.transform = `scale(${displayScale})`;
		screen.style.transformOrigin = 'top left';
		screen.parentElement?.style.setProperty('width', `${config.width * displayScale}px`);
		screen.parentElement?.style.setProperty('height', `${config.height * displayScale}px`);
		fitFullscreen();
		setPhase(0, 'Checking browser support…');
		const url = new URL('./runtime/web.mjs', document.baseURI).href;
		const sdk: typeof import('../js/web.ts') = await import(/* @vite-ignore */ url);
		const support = await sdk.checkSupport();
		diagnostics.info('browser support', support);
		if (!support.ok) throw new Error(`${support.problems.join('. ')}. Use a current Chrome or Chromium browser with JSPI support.`);
		if (!crossOriginIsolated) throw new Error('Browser isolation is not active. Reload once after the service worker installs, and allow service workers for this site.');
		setPhase(1, 'Loading Android startup files…');
		const [runtime, initScript, home, assets] = await Promise.all([
			checkedFetch('./android/runtime.sh', signal).then(response => response.text()),
			checkedFetch('./android/start-init.sh', signal).then(response => response.text()),
			checkedFetch('./android/home.apk', signal).then(response => response.arrayBuffer()),
			checkedFetch('./android/boot.json', signal).then(response => response.json()).then(parseBootAssets),
		]);
		const renderer = browserGraphics();
		if (renderer.kind === 'unavailable') throw new Error('Android requires WebGL2 for its virtio-gpu display. Enable hardware acceleration or use a browser with WebGL2 support.');
		if (renderer.kind === 'software') diagnostics.warn('WebGL uses a browser software renderer', renderer);
		guestGraphics = undefined; lastGraphics = { profile: 'virtio-gpu', browser: renderer };
		diagnostics.info('boot assets and graphics selection', { build: assets.identity, config, renderer });
		const cpus = config.cpus;
		if (cpus > assets.maxCpus) throw new Error(`This kernel supports up to ${assets.maxCpus} ${assets.maxCpus === 1 ? 'CPU' : 'CPUs'}. Choose a supported CPU count.`);
		void pruneAndroidAssets(assets.identity).catch(cause => appendLog(`Download cache unavailable: ${String(cause)}\n`));
		const versionedAsset = (path: string) => {
			const url = new URL(path, document.baseURI);
			url.searchParams.set('v', assets.identity);
			if (/\/startup\.(?:gz|zst)$/.test(url.pathname) && assets.startup) url.searchParams.set('sha256', assets.startup.sha256);
			return url.href;
		};
		const checkpointIdentity = `virtio-preinit-v1:${assets.identity}:2048:${performanceKey(config)}:${networkSearch(network)}:${assets.startup?.sha256 ?? 'local'}:android-checkpoint-v5`;
		const forgetCheckpoint = async () => {
			try { await clearAndroidCheckpoint(checkpointIdentity); }
			catch (cause) { appendLog(`Could not clear local checkpoint: ${String(cause)}\n`); }
		};
		let restore: Awaited<ReturnType<typeof loadAndroidCheckpoint>>;
		let compiledData: Uint8Array | undefined;
		if (config.compile === 'speed') {
			try { compiledData = await loadCompiledData(checkpointIdentity); }
			catch (cause) {
				diagnostics.warn('compiled app cache unavailable', cause);
				try { await clearCompiledData(checkpointIdentity); } catch { /* Storage is optional. */ }
			}
		}
		let needsCompilation = config.compile === 'speed' && !compiledData;
		const etaIdentity = `${assets.identity}:${performanceKey(config)}:virtio-gpu:${network.mode}:${assets.startup?.sha256 ?? 'none'}:${launchApk ? 'app' : 'desktop'}`;
		let etaRoute: BootRoute = 'webgl';
		const configureEta = () => eta.configure(etaIdentity, etaRoute, needsCompilation, false);
		configureEta();
		if (assets.checkpoint === true) {
			setPhase(1, 'Checking for a saved Android startup…');
			try { restore = await loadAndroidCheckpoint(checkpointIdentity); }
			catch (cause) {
				appendLog(`Local checkpoint unavailable: ${String(cause)}\n`);
				await forgetCheckpoint();
			}
			cacheMessage.textContent = restore ? 'Using prepared startup. Android recreates its graphics resources.' : 'Preparing Android graphics. Downloaded files remain cached.';
		}
		if (restore) etaRoute = 'webgl-local';
		configureEta();
		if (!restore && assets.startup && packagedPerformanceMatches(config, assets.startup.cpus, assets.startup.network, network.mode === 'wisp')) {
			setPhase(1, 'Downloading prebooted Android…');
			try {
				const artifact = assets.startup;
				restore = await fetchStartupCheckpoint(versionedAsset(`./android/startup.${artifact.codec === 'gzip' ? 'gz' : 'zst'}`), artifact, signal, loaded => {
					eta.transfer(loaded, artifact.bytes);
					setBootProgress({ max: artifact.bytes, value: loaded });
					if (loaded === artifact.bytes) setPhase(1, 'Unpacking prebooted Android…');
					downloadDetail.textContent = `Prebooted Android: ${(loaded / 1048576).toFixed(1)} / ${(artifact.bytes / 1048576).toFixed(1)} MiB`;
				});
				setPhase(1, 'Preparing prebooted Android…');
				await bindStartupDisks(restore, artifact, [versionedAsset('./android/system.erofs')], signal);
				cacheMessage.textContent = 'Using prepared Android startup. Starting the Android framework and GPU.';
			} catch (cause) {
				restore = undefined;
				signal.throwIfAborted();
				eta.invalidate(); etaRoute = 'cold'; configureEta();
				appendLog(`Prebooted Android unavailable: ${String(cause)}\n`);
				cacheMessage.textContent = 'Prebooted startup unavailable. Starting Android from prepared data.';
			}
		}
		for (;;) {
			const restoring = restore !== undefined;
			diagnostics.info('startup route', { route: etaRoute, restoring, needsCompilation });
			let compiledFilesChanged = false;
			let appPreparationStarted = false;
			let interactionPreparationStarted = false;
			const attempt = new AbortController();
			const restoreDeadline = restoring ? setTimeout(() => attempt.abort(new Error('Prepared Android startup did not resume within 90 seconds')), 90_000) : undefined;
			const attemptSignal = AbortSignal.any([signal, attempt.signal]);
			try {
				setPhase(1, restoring ? 'Restoring saved Android startup…' : 'Booting Linux and opening Android disks…');
				const instance = await sdk.createKernel({
					kernel: versionedAsset('./runtime/unkernel.wasm'),
					memoryMiB: 2048, memoryFallbackMiB: [], cpus, worker: true, signal: attemptSignal, restore,
					cmdline: `console=hvc0 rdinit=/init loglevel=3 kwinput.touch=1 -- androidboot.hardware=virtio androidboot.selinux=permissive androidboot.verifiedbootstate=orange androidboot.lcd_density=${config.density} androidboot.hwui_renderer=skiagl androidboot.nobootanim=1`,
					gl: { eager: true },
					gpu: true, display: { width: config.width, height: config.height },
					net: network.mode === 'wisp' ? { kind: 'net', backend: { kind: 'wisp', servers: network.servers } } : undefined,
					disks: ['system'].map(name => ({ kind: 'http', url: versionedAsset(`./android/${name}.erofs`), readOnly: true })),
					onProgress: event => {
						if (signal.aborted) return;
						switch (event.stage) {
							case 'download': {
								const name = event.what === 'kernel' ? 'Linux kernel' : 'initial filesystem';
								setPhase(1, `Downloading ${name}…`);
								const loaded = (event.loaded / 1048576).toFixed(1);
								downloadDetail.textContent = `${name}: ${loaded}${event.total > 0 ? ` / ${(event.total / 1048576).toFixed(1)}` : ''} MiB downloaded`;
								if (event.total > 0) {
									setBootProgress({ max: event.total, value: event.loaded });
									eta.transfer(event.loaded, event.total);
									setBootProgress({ label: downloadDetail.textContent });
								}
								break;
							}
							case 'worker': break;
							case 'compile': setPhase(1, 'Compiling the Linux kernel…'); break;
							case 'compiled': setPhase(1, 'Linux kernel compiled. Preparing memory…'); break;
							case 'memory': setPhase(1, 'Allocating Android memory…'); break;
							case 'instantiate': setPhase(1, 'Initializing the Linux kernel…'); break;
							case 'start': setPhase(1, 'Booting Linux and opening Android disks…'); break;
							default: { const exhaustive: never = event; return exhaustive; }
						}
					},
					log: message => appendLog(`${message}\n`),
					onOutput: bytes => appendLog(new TextDecoder().decode(bytes)),
				});
				vm = instance;
				if (instance.stats().cpus !== cpus || instance.memoryMiB !== 2048) {
					throw new Error('The Android session did not start with the requested CPU count and memory.');
				}
				if (!instance.gl?.gpu) throw new Error('WebGL2 could not initialize the Android GPU.');
				await instance.gl.ready;
				displaySession = createDirectDisplay(instance, screen, config.width, config.height);
				clearInterval(graphicsTicker);
				graphicsTicker = setInterval(updateGraphics, 1000);
				signal.throwIfAborted();
				const exec = async (command: string, input?: Uint8Array, commandSignal = attemptSignal) => {
					const commandStarted = performance.now();
					const summary = command.trim().split('\n')[0]?.slice(0, 180);
					diagnostics.info('guest command started', { command: summary, inputBytes: input?.byteLength ?? 0 });
					let result;
					try {
						result = await instance.exec('/bin/sh', ['-ec', command], { input, signal: commandSignal, env: { ANDROID_DISK_FORMAT: 'erofs' } });
					} catch (cause) {
						diagnostics.error('guest command interrupted', { command: summary, elapsedMs: Math.round(performance.now() - commandStarted), cause });
						throw cause;
					}
					const detail = { command: summary, elapsedMs: Math.round(performance.now() - commandStarted), exitCode: result.exitCode, stdout: result.stdout.slice(-8000), stderr: result.stderr.slice(-8000) };
					if (result.exitCode === 0) diagnostics.info('guest command finished', detail);
					else diagnostics.error('guest command failed', detail);
					if (result.exitCode !== 0) throw new Error(`Android setup failed (exit ${result.exitCode}): ${result.stderr || result.stdout || command.slice(0, 240)}`);
					return result.stdout;
				};
				setPhase(2, 'Preparing Android hardware and display…');
				if (!restoring) {
					const configuredRuntime = performanceRuntime(runtime, config);
					await exec(configuredRuntime);
					await exec('cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', new Uint8Array(home));
					if (assets.seed) {
						setPhase(2, 'Loading prepared Android data…');
						const response = await checkedFetch('./android/data.tar.gz', signal);
						if (!response.body) throw new Error('Prepared Android data download has no body');
						const data = new Uint8Array(assets.seed.bytes);
						let offset = 0;
						for await (const chunk of response.body) {
							if (offset + chunk.length > data.length) throw new Error('Prepared Android data exceeds the expected size');
							data.set(chunk, offset); offset += chunk.length;
							setBootProgress({ max: data.length, value: offset });
							downloadDetail.textContent = `Prepared data: ${(offset / 1048576).toFixed(1)} / ${(data.length / 1048576).toFixed(1)} MiB`;
						}
						await verifySeed(data, assets.seed);
						setPhase(2, 'Restoring prepared Android data…');
						await exec('tar -xzf - -C /android/data', data);
					}
				}
				if (!restoring && assets.checkpoint === true) {
					setPhase(2, 'Saving prepared WebGL startup…');
					try {
						const snapshot = await instance.snapshot({ dropCaches: true });
						await saveAndroidCheckpoint(checkpointIdentity, snapshot);
						cacheMessage.textContent = 'Prepared WebGL startup saved. Later launches skip system setup and recreate Android graphics.';
					} catch (cause) { appendLog(`Prepared WebGL startup was not saved: ${String(cause)}\n`); }
				}
				if (compiledData) {
					setPhase(2, 'Restoring compiled Android apps…');
					try { await applyCompiledData(instance, compiledData, signal); }
					catch (cause) {
						diagnostics.warn('compiled apps could not be restored; preparing them again', cause);
						compiledData = undefined; needsCompilation = true; eta.invalidate();
						try { await clearCompiledData(checkpointIdentity); } catch { /* Storage is optional. */ }
					}
				}
				await exec('cat > /tmp/android-start-init.sh', new TextEncoder().encode(initScript));
				await exec('setsid /bin/unshare -m -p -f --mount-proc=/android/proc /bin/sh /tmp/android-start-init.sh </dev/null >/tmp/android-init.log 2>&1 & echo $! > /tmp/android-init-parent');
				const initPid = (await exec('cat /tmp/android-init-parent')).trim();
				if (!/^[1-9][0-9]*$/.test(initPid)) throw new Error('Saved Android init process is missing');
				const drain = async (stream: ReadableStream<Uint8Array>) => { for await (const bytes of stream) appendLog(new TextDecoder().decode(bytes)); };
				const androidLogs = await instance.spawn('/bin/sh', ['-c', `
	for i in $(seq 300); do
		children=$(cat /proc/${initPid}/task/${initPid}/children 2>/dev/null || true)
		for child in $children; do
			if [ -S "/proc/$child/root/dev/socket/logdr" ] && [ "$(nsenter -t "$child" -m -p /system/bin/getprop logd.ready 2>/dev/null)" = true ]; then
				exec nsenter -t "$child" -m -p /system/bin/logcat -v brief
			fi
		done
		sleep 1
	done`], { pty: false });
				void Promise.all([drain(androidLogs.stdout), drain(androidLogs.stderr)]).catch(cause => { if (!signal.aborted) appendLog(String(cause)); });
				setPhase(3, launchApk ? 'Starting Android 17 for the linked app…' : 'Starting Android 17 and waiting for its launcher…');
				await exec(`for i in $(seq 450); do for child in $(cat /proc/${initPid}/task/${initPid}/children); do [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed 2>/dev/null)" != 1 ] || exit 0; done; sleep 2; done; exit 1`);
				const homeNamespace = (await exec(`cat /proc/${initPid}/task/${initPid}/children`)).trim().split(/\s+/)[0];
				if (!homeNamespace || !/^[1-9][0-9]*$/.test(homeNamespace)) throw new Error('Android launcher namespace is unavailable');
				let homeComponent = '', homePackage: string | undefined;
				if (!launchApk) {
					homeComponent = await resolveAndroidHome({ exec, android: `nsenter -t ${homeNamespace} -m -p /system/bin/` });
					homePackage = homeComponent.split('/')[0];
					await exec(`for i in $(seq 450); do
		children=$(cat /proc/${initPid}/task/${initPid}/children 2>/dev/null || true)
		[ -n "$children" ] || { echo 'Android init exited' >&2; exit 1; }
		for child in $children; do
			if [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed 2>/dev/null)" = 1 ]; then
					if true; then
						for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
							nsenter -t "$child" -m -p /system/bin/cmd settings put global "$setting" 0
						done
						nsenter -t "$child" -m -p /system/bin/cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
						nsenter -t "$child" -m -p /system/bin/cmd settings put secure navigation_mode 0
						nsenter -t "$child" -m -p /system/bin/am start -a android.intent.action.MAIN -c android.intent.category.HOME
					fi
					for attempt in $(seq 120); do
						if nsenter -t "$child" -m -p /system/bin/dumpsys activity activities | grep topResumedActivity | grep -Fq '${homePackage}/'; then
							exit 0
						fi
						sleep 2
					done
					echo 'Android booted but its launcher did not become active. Download the startup report.' >&2
					exit 1
			fi
			break
		done
		sleep 2
	done
	echo 'Android is not reporting boot complete. Download the startup report' >&2
	exit 1`);
				}
				if (config.compile === 'speed' && (needsCompilation || !restoring)) {
					const namespace = (await exec(`cat /proc/${initPid}/task/${initPid}/children`)).trim().split(/\s+/)[0];
					if (!namespace || !/^[1-9][0-9]*$/.test(namespace)) throw new Error('Android compilation namespace is unavailable');
					appPreparationStarted = true;
					phaseNames[4] = 'Apps & launcher';
					compiledFilesChanged = await compileAndroidApps(exec, `nsenter -t ${namespace} -m -p /system/bin/`, name => setPhase(4, `Preparing ${name}. First-time compilation can take several minutes…`));
					appendLog('ART confirmed speed compilation for Settings, Launcher and SystemUI.\n');
				}
				signal.throwIfAborted();
				if (!launchApk) {
					setPhase(4, 'Android launcher active. Waiting for its display…');
					while (visiblePixels() < 5000) {
						attemptSignal.throwIfAborted();
						await new Promise(resolve => setTimeout(resolve, 1000));
					}
					setPhase(4, 'Android launcher drawn. Waiting for it to accept input…');
					await exec(`for i in $(seq 120); do
	for child in $(cat /proc/${initPid}/task/${initPid}/children); do
		if nsenter -t "$child" -m -p /system/bin/dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -Fq '${homePackage}/' &&
		   nsenter -t "$child" -m -p /system/bin/dumpsys -t 5 activity ${homeComponent} > /tmp/android-launcher-ready &&
		   grep -q 'View Hierarchy:' /tmp/android-launcher-ready &&
		   ! grep -Eq 'FloatingIconView|FloatingWidgetView' /tmp/android-launcher-ready &&
		   nsenter -t "$child" -m -p /system/bin/dumpsys window windows | sed -En '/WindowStateAnimator.*(NavigationBar|Taskbar)/,/mForceSeamlesslyRotate/p' | grep -q 'mDrawState=HAS_DRAWN' &&
		   nsenter -t "$child" -m -p /system/bin/dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list > /tmp/android-systemui-ready &&
		   grep -q 'Dump took' /tmp/android-systemui-ready; then
			exit 0
		fi
		break
	done
	sleep 2
done
echo 'The launcher is drawn but is not responding to Android input yet' >&2
exit 1`);
				}
				const namespace = (await exec(`cat /proc/${initPid}/task/${initPid}/children`)).trim().split(/\s+/)[0];
				if (!namespace || !/^[1-9][0-9]*$/.test(namespace)) throw new Error('Android app installation namespace is unavailable');
				clearTimeout(restoreDeadline);
				interactionPreparationStarted = true;
				if (!launchApk) setPhase(4, 'Preparing app rendering and testing Home navigation…');
				const inputSignal = AbortSignal.any([attemptSignal, AbortSignal.timeout(config.cpus === 1 ? 180_000 : 90_000)]);
				if (!launchApk) {
					try {
						interactionTimings = await prepareAndroidInteraction({
							exec: command => exec(command, undefined, inputSignal), android: `nsenter -t ${namespace} -m -p /system/bin/`,
							home: () => {
								if (!instance.evdev) throw new Error('Android input device is unavailable');
								return clickAndroidHome({ evdev: instance.evdev, height: config.height, density: config.density });
							},
						});
					} catch (cause) {
						diagnostics.error('interaction verification failed', { cause, state: diagnosticState() });
						try {
							const android = `nsenter -t ${namespace} -m -p /system/bin/`;
							const output = await exec(`${android}dumpsys -t 2 input || true
${android}dumpsys -t 2 activity activities || true
${android}dumpsys -t 2 window windows || true
${android}logcat -d -t 80 -v brief || true`, undefined, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
							diagnostics.error('Android input, focus, windows and recent logcat at failure', output.slice(-48000));
						} catch (inspectionError) {
							diagnostics.warn('Android failure inspection unavailable', inspectionError);
						}
						throw cause;
					}
					appendLog(`Interaction preparation: Settings ${Math.round(interactionTimings.settingsMs)} ms, Home ${Math.round(interactionTimings.homeMs)} ms\n`);
				}
				signal.throwIfAborted();
				if (!launchApk) placeholder.hidden = true;
				clearTimeout(restoreDeadline);
				clearTimeout(deadline);
				setPhase(4, 'Applying browser appearance, clock and device settings…');
				apkSession = { vm: instance, namespace, signal };
				await deviceSettings.connect(apkSession);
				if (launchApk) {
					await exec(`nsenter -t ${namespace} -m -p /system/bin/settings put system screen_off_timeout 2147483647
nsenter -t ${namespace} -m -p /system/bin/input keyevent KEYCODE_WAKEUP
nsenter -t ${namespace} -m -p /system/bin/wm dismiss-keyguard`);
				}
				if (launchApk) {
					const reveal = () => {
						if (signal.aborted || controller !== session) return;
						displayShown = true;
						placeholder.hidden = true;
						screen.inert = false;
					};
					appOpened = await installApp(launchApk, { direct: true, download: apkDownload, onDisplayed: reveal, onProgress: label => setPhase(4, label) });
					signal.throwIfAborted();
					if (!appOpened) {
						await exec(`nsenter -t ${namespace} -m -p /system/bin/am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
					}
					reveal();
				}
				{
					guestGraphics = await inspectAndroidGraphics(command => exec(command, undefined, AbortSignal.any([attemptSignal, AbortSignal.timeout(30000)])), `nsenter -t ${namespace} -m -p /system/bin/`);
					diagnostics.info('Android graphics driver verified', guestGraphics);
					if (instance.gl?.stats.gpu?.errors || instance.gl?.stats.gpu?.glErrors) throw new Error('Android GPU rendering reported errors. Download the startup report.');
					updateGraphics();
				}
				if (!instance.gl.gpu.scanout || !displaySession?.stats.frames) throw new Error('Android did not present a full frame through WebGL. Stop and inspect the startup report.');
				setPhase(5, 'Finalizing Android session…');
				setBootProgress({ value: null, label: 'Finalizing Android session' });
				if (config.compile === 'speed' && (compiledFilesChanged || !compiledData)) {
					setPhase(5, 'Saving compiled apps for later WebGL launches…');
					try {
						const archive = await exportCompiledData(instance, signal);
						await saveCompiledData(checkpointIdentity, archive);
						cacheMessage.textContent = `Compiled apps saved on this device (${(archive.size / 1048576).toFixed(0)} MiB). Later WebGL launches reuse them and recreate graphics.`;
					} catch (cause) { diagnostics.warn('compiled apps could not be saved', cause); }
				}
				signal.throwIfAborted();
				diagnostics.info('interaction verified', { ...interactionTimings, state: diagnosticState() });
				screen.inert = false;
				signal.throwIfAborted();
				setPhase(5, launchApk ? (appOpened ? 'Linked app ready' : (apkMessage.textContent || 'The linked app could not open.')) : 'Android interface ready');
				setBootProgress({ max: 1, value: 1, label: status.textContent ?? 'Android ready' });
				light.classList.add('running');
				eta.complete();
				try {
					const settings = parseLaunchSettings({ cpus: cpuMode.value, display: displayMode.value, graphics: graphicsMode.value, compile: compileMode.value, memory: memoryMode.value });
					localStorage.setItem(launchSettingsKey, JSON.stringify(settings));
				} catch (cause) { diagnostics.warn('successful setup could not be remembered', cause); }
				break;
			} catch (cause) {
				if (!restoring || signal.aborted || appPreparationStarted || interactionPreparationStarted) throw cause;
				eta.invalidate(); etaRoute = 'cold'; needsCompilation = config.compile === 'speed'; configureEta();
				appendLog(`Saved startup failed; starting Android normally: ${String(cause)}\n`);
				cacheMessage.textContent = 'Saved startup could not resume. Starting Android normally and replacing it when ready.';
				displaySession?.dispose(); displaySession = undefined;
				const failed = vm; vm = undefined;
				await failed?.stop();
				await forgetCheckpoint();
				signal.throwIfAborted();
				restore = undefined;
				needsCompilation = config.compile === 'speed';
				setPhase(1, 'Saved startup unavailable. Starting Android normally…');
			} finally {
				clearTimeout(restoreDeadline);
			}
		}
	} catch (cause) {
		if (!signal.aborted) report(cause);
		await shutdown();
		status.textContent = signal.aborted && error.hidden ? 'Stopped' : 'Unable to start';
	} finally {
		clearInterval(ticker);
		document.removeEventListener('visibilitychange', visibility);
		clearTimeout(deadline);
		updateProgress();
		busy = false;
		controls();
	}
}
launch.addEventListener('click', () => { void boot(); });
configureSession.addEventListener('click', () => { if (!busy && !vm) showSessionScreen('setup'); });
start.addEventListener('click', () => { void boot(); });
stop.addEventListener('click', () => { void shutdown().then(() => { status.textContent = 'Stopped'; }).catch(report); });
controls();

if (initialApkLaunch.mode === 'app') {
	if (networkConfigurationError) {
		launchError.textContent = networkConfigurationError;
		launchError.hidden = false;
	} else void boot();
}
