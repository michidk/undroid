// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { NativeSelect, NativeSelectOption } from './components/ui/native-select';
import { performancePresets, selectedPreset, localRelay, localWispCommand, windowsWispCommand, browserLaunchSettings } from './launch-settings';

const requirements = [
	['Browser', 'A current Chrome or Chromium browser.'],
	['Resources', 'Serious CPU power and 2 GiB of memory.'],
	['Startup', 'Can take several minutes. Keep this tab visible.'],
	['Apps', 'ARM64 and universal APKs. App compatibility varies.'],
	['Internet', 'Through a WISP relay, or offline.'],
	['Device', 'Simulated theme, clock and battery.'],
] as const;

export function Welcome({ hidden }: { hidden: boolean }) {
	return <section className="welcome" hidden={hidden} aria-labelledby="welcome-title">
		<h1 id="welcome-title">Android 17 in a browser tab</h1>
		<p className="welcome-description">Boot Android 17, install an APK, and see what your app can do. Everything runs locally in this tab.</p>
		<p className="welcome-explanation">Undroid runs a real Linux kernel in WebAssembly, with Android’s app framework and WebGL graphics on top.</p>
		<dl className="welcome-requirements">{requirements.map(([term, detail]) => <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>)}</dl>
	</section>;
}

export function PerformancePresets() {
	const [selected, setSelected] = useState(() => { const settings = browserLaunchSettings(); return selectedPreset(settings.cpus, settings.display, settings.graphics); });
	useEffect(() => {
		const update = () => {
			const cpu = document.getElementById('cpu-mode'), display = document.getElementById('display-mode'), graphics = document.getElementById('graphics-mode');
			if (cpu instanceof HTMLSelectElement && display instanceof HTMLSelectElement && graphics instanceof HTMLSelectElement) setSelected(selectedPreset(cpu.value, display.value, graphics.value));
		};
		const controls = ['cpu-mode', 'display-mode', 'graphics-mode'].map(id => document.getElementById(id));
		for (const control of controls) control?.addEventListener('change', update);
		return () => { for (const control of controls) control?.removeEventListener('change', update); };
	}, []);
	return <fieldset className="performance-presets"><legend>Performance</legend>
		<div className="performance-options">{performancePresets.map(preset => <label key={preset.id} className="performance-option">
			<input type="radio" name="performance-preset" value={preset.id} checked={selected === preset.id} onChange={() => {
				for (const [id, value] of [['cpu-mode', preset.cpus], ['display-mode', preset.display], ['graphics-mode', preset.graphics]] as const) {
					const control = document.getElementById(id);
					if (control instanceof HTMLSelectElement) { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); }
				}
			}} />
			<strong>{preset.name}</strong><span>{preset.detail}</span>{preset.id === 'medium' && <small>Default</small>}
		</label>)}</div>
		<p className="preset-note" aria-live="polite">{selected === 'custom' ? 'Custom configuration. Your advanced settings are in use.' : 'More cores use more host CPU. Every profile uses WebGL and 2 GiB of RAM.'}</p>
	</fieldset>;
}

export function LaunchAction() {
	return <div className="launch-action"><Button id="launch" size="lg">Launch Android</Button><Button id="copy-config" type="button" variant="outline">Copy configuration link</Button><p id="config-link-message" role="status" aria-live="polite" /><p>Keep this tab visible while Android boots. Your last working setup is remembered.</p><p id="launch-error" role="alert" hidden /></div>;
}

export function StartupTarget() {
	const initialUrl = new URLSearchParams(location.search).get('apk');
	const [app, setApp] = useState(initialUrl !== null);
	return <div className="space-y-3 border-b border-border py-5">
		<div className="space-y-2"><Label htmlFor="launch-target">Start with</Label>
		<NativeSelect id="launch-target" defaultValue={app ? 'app' : 'desktop'} onChange={event => setApp(event.target.value === 'app')}>
			<NativeSelectOption value="desktop">Home screen</NativeSelectOption>
			<NativeSelectOption value="app">An app</NativeSelectOption>
		</NativeSelect></div>
		<div hidden={!app} className="space-y-2"><Label htmlFor="launch-apk-url">APK download URL</Label><Input id="launch-apk-url" type="url" defaultValue={initialUrl ?? ''} placeholder="https://example.com/app.apk" autoComplete="off" spellCheck={false} /><p className="hint">Install and open this app after Android starts. Use an ARM64 or universal APK.</p></div>
	</div>;
}

export function LocalWispHelp() {
	const [platform, setPlatform] = useState(navigator.userAgent.includes('Windows') ? 'windows' : 'unix');
	const command = platform === 'windows' ? windowsWispCommand : localWispCommand;
	const [copied, setCopied] = useState(false);
	const [copyError, setCopyError] = useState('');
	return <details className="local-wisp-help"><summary>Run a local WISP relay</summary>
		<p className="hint">A relay on this computer may reduce network latency. Android’s CPU emulation can still limit downloads.</p>
		<p className="hint">With Python 3.11+ installed, paste this into a terminal and leave it running:</p>
		<div className="space-y-2"><Label htmlFor="wisp-platform">Terminal commands for</Label><NativeSelect id="wisp-platform" value={platform} onChange={event => { setPlatform(event.target.value); setCopied(false); setCopyError(''); }}><NativeSelectOption value="unix">macOS / Linux</NativeSelectOption><NativeSelectOption value="windows">Windows · PowerShell</NativeSelectOption></NativeSelect></div>
		<pre><code>{command}</code></pre>
		<div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => {
			if (!navigator.clipboard) { setCopyError('Select and copy the commands above. Clipboard access is unavailable.'); return; }
			void navigator.clipboard.writeText(command).then(() => { setCopied(true); setCopyError(''); }, () => setCopyError('Select and copy the commands above. Clipboard access is unavailable.'));
		}}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy commands'}</Button>
		<Button type="button" variant="secondary" size="sm" onClick={() => {
			const mode = document.getElementById('network-mode'), relays = document.getElementById('relays');
			if (mode instanceof HTMLSelectElement && relays instanceof HTMLTextAreaElement) { mode.value = 'wisp'; mode.dispatchEvent(new Event('change', { bubbles: true })); relays.value = localRelay; relays.dispatchEvent(new Event('input', { bubbles: true })); }
		}}>Use local relay</Button></div>
		<p className="hint" role="status">{copyError}</p>
		<p className="hint">Relay URL: <code>{localRelay}</code>. It must run on the same computer as your browser. Allow local network access if your browser asks. Remote relays require a secure <code>wss://</code> endpoint.</p>
		<a className="hint underline" href="https://github.com/MercuryWorkshop/wisp-server-python#running-the-server" target="_blank" rel="noreferrer">WISP server documentation</a>
	</details>;
}
