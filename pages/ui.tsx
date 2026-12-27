// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { androidCpuCounts, androidDisplayOptions } from '../guest/android/performance.ts';
import { useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Expand, Play, Square } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './components/ui/accordion';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { NativeSelect, NativeSelectOption } from './components/ui/native-select';
import { Progress } from './components/ui/progress';
import { Separator } from './components/ui/separator';
import { Textarea } from './components/ui/textarea';
import { Welcome, PerformancePresets, StartupTarget, LaunchAction, LocalWispHelp } from './welcome';
import { sessionScreen, subscribeSessionScreen } from './session-screen';
import { bootProgress, subscribeBootProgress } from './progress';

function Section({ value, title, children, badge, hidden }: { value: string; title: string; children: ReactNode; badge?: ReactNode; hidden?: boolean }) {
	return <AccordionItem value={value} hidden={hidden}>
		<AccordionTrigger className="px-0 py-4 hover:no-underline"><span>{title}</span>{badge}</AccordionTrigger>
		<AccordionContent forceMount className="space-y-4 px-0 pb-5">{children}</AccordionContent>
	</AccordionItem>;
}
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
	return <div className="space-y-2"><Label htmlFor={id}>{label}</Label>{children}</div>;
}
function StartupProgress() {
	const state = useSyncExternalStore(subscribeBootProgress, () => bootProgress);
	return <Progress id="boot-progress" hidden={!state.visible} value={state.value === null ? null : state.value / state.max * 100} aria-labelledby="status" aria-valuetext={state.label} className="h-1.5" />;
}
function App() {
	const setup = useSyncExternalStore(subscribeSessionScreen, sessionScreen) === 'setup';
	return <>
		<header className="site-header">
			<a className="brand" href="./" aria-label="Undroid home">Undroid</a>
			<a href="https://github.com/michidk/undroid">Source on GitHub</a>
		</header>
		<main className={`workspace${setup ? ' setup-layout' : ''}`} aria-label={setup ? 'Set up Android' : 'Android workspace'}>
			<h1 className="sr-only" hidden={setup}>Android workspace</h1>
			<Welcome hidden={!setup} />
			<aside className="panel" aria-label="Session controls">
				<div className="session-controls">
					<div className="session-heading"><h2>{setup ? 'Session setup' : 'Session'}</h2><p className="session-specs">Android 17 · ARM64 · 2 GiB RAM · <output id="display-size">360 × 640</output></p></div>
					<div hidden={!setup}><PerformancePresets /></div>
					<div hidden={!setup}><StartupTarget /></div>
					<Accordion type="multiple" defaultValue={['apps']}>
						<Section hidden={setup} value="apps" title="Install an app">
							<p className="hint">Use an ARM64 or universal APK.</p>
							<Field id="apk-file" label="APK file"><Input id="apk-file" type="file" accept=".apk" className="cursor-pointer text-xs file:mr-2 file:text-xs" /></Field>
							<form id="apk-form" className="space-y-3"><Field id="apk-url" label="APK URL"><Input id="apk-url" type="url" placeholder="https://example.com/app.apk" autoComplete="off" spellCheck={false} /></Field><div className="flex flex-wrap gap-2"><Button id="install-url" type="submit" size="sm">Install link</Button><Button id="share-apk" type="button" variant="outline" size="sm">Copy app link</Button></div></form>
							<Separator />
							<div className="flex flex-wrap gap-2"><Button id="fdroid" type="button" variant="secondary" size="sm">Try F-Droid</Button><Button id="android-apps" type="button" variant="outline" size="sm" disabled>Show apps</Button></div>
							<p id="apk-message" className="hint" role="status" aria-live="polite">Start Android to install an app. APK links need internet.</p>
						</Section>
						<Section value="device" title={setup ? 'Advanced settings' : 'Device settings'}>
							<div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">System image</span><span>Android 17 · ARM64</span></div>
							<Field id="cpu-mode" label="CPU cores"><NativeSelect id="cpu-mode" defaultValue="2">{androidCpuCounts.map(count => <NativeSelectOption key={count} value={String(count)}>{count} {count === 1 ? 'core' : 'cores'}</NativeSelectOption>)}</NativeSelect></Field>
							<Field id="display-mode" label="Display size"><NativeSelect id="display-mode" defaultValue="standard">{androidDisplayOptions.map(option => <NativeSelectOption key={option.id} value={option.id}>{option.label}</NativeSelectOption>)}</NativeSelect></Field>
							<p className="hint">More cores use more host CPU. Full HD and QHD render more pixels and may reduce responsiveness.</p>
							<Field id="graphics-mode" label="Graphics"><NativeSelect id="graphics-mode" defaultValue="webgl"><NativeSelectOption value="webgl">WebGL · default</NativeSelectOption></NativeSelect></Field>
							<p id="graphics-message" className="hint" role="status">Android displays directly through virtio-gpu and WebGL2. Hardware acceleration depends on your browser.</p>

							<Field id="memory-mode" label="Android memory behavior"><NativeSelect id="memory-mode" defaultValue="normal"><NativeSelectOption value="normal">Standard</NativeSelectOption><NativeSelectOption value="low">Low memory · fewer background apps</NativeSelectOption></NativeSelect></Field>
							<p className="hint">Low-memory mode reduces background retention. Apps may reload more often.</p>
							<Field id="compile-mode" label="Prepare built-in apps"><NativeSelect id="compile-mode"><NativeSelectOption value="off">Standard startup</NativeSelectOption><NativeSelectOption value="speed">Compile Settings, Launcher and SystemUI</NativeSelectOption></NativeSelect></Field>
							<p id="performance-message" className="hint">Changing settings initializes Android again. App preparation can take tens of minutes; use at least 2 cores. Later software launches can reuse the saved startup.</p>
						</Section>
						<Section value="network" title="Internet connection" badge={<Badge id="network-badge" variant="outline" className="ml-auto">WISP</Badge>}>
							<p className="hint">Shared public relays can be slow. You can use your own relay, run one locally, or launch offline.</p>
							<form id="network-form" className="space-y-4"><Field id="network-mode" label="Connection"><NativeSelect id="network-mode"><NativeSelectOption value="wisp">Internet through WISP</NativeSelectOption><NativeSelectOption value="offline">Offline</NativeSelectOption></NativeSelect></Field>
								<div id="relay-fields" className="space-y-2"><Label htmlFor="relays">WISP relays</Label><Textarea id="relays" rows={3} spellCheck={false} autoComplete="off" autoCapitalize="none" aria-describedby="relay-note" className="font-mono text-xs" /><p id="relay-note" className="hint">One URL per line. Relays carry your Android traffic. Use a relay you trust or host your own.</p></div>
								<div className="flex flex-wrap gap-2"><Button type="submit" size="sm">Save settings</Button><Button id="share" type="button" variant="outline" size="sm">Copy session link</Button></div><p id="network-message" className="hint" role="status" aria-live="polite" />
							<LocalWispHelp /></form>
						</Section>
						<Section hidden={setup} value="startup" title="Saved startup"><p id="cache-message" className="hint">The first launch initializes Android. Saved startup and downloaded system files can make later launches faster on this device.</p><Button id="clear-startup" type="button" variant="outline" size="sm">Clear saved startup</Button></Section>
						<Section hidden={setup} value="help" title="Help & compatibility"><p className="hint">Use a current Chrome or Chromium browser with WebAssembly JSPI. The first visit may reload once to enable browser isolation.</p><p className="hint">Android startup can take several minutes. Keep this tab visible. Software graphics can still freeze or respond slowly.</p><p className="hint">Split APK bundles and Google Play services are not included. An ?apk= link installs its APK after startup.</p></Section>
					</Accordion>
					<div hidden={!setup}><LaunchAction /></div>
				</div>
				<p hidden={setup} className="hint mt-4">Stopping discards installed apps and session changes.</p>
			</aside>
			<section hidden={setup} className="device-area" aria-label="Android virtual machine">
				<div className="device-toolbar"><Button id="configure-session" variant="ghost" size="sm">Setup</Button><div className="flex gap-2"><Button id="start"><Play className="fill-current" />Start Android</Button><Button id="stop" variant="outline" disabled><Square />Stop</Button></div><Button id="fullscreen" variant="ghost" size="icon" aria-label="Open Android display fullscreen" title="Fullscreen"><Expand /></Button></div>
				<div className="device-status"><span id="light" className="light" /><span id="status" role="status" aria-live="polite">Ready to start</span></div>
				<div className="stage" id="stage"><div className="device-frame"><div id="display" aria-label="Interactive Android display" /><p id="placeholder"><strong>Android is stopped</strong><span>Start Android to boot a session.</span></p></div></div>
				<div id="startup-progress" className="boot-progress"><ol id="boot-phases" className="boot-phases" aria-label="Startup stages" hidden>{['Browser', 'Linux', 'Display', 'Android', 'Launcher'].map(name => <li key={name}>{name}</li>)}</ol><StartupProgress /><span id="download-detail" /><div hidden><span id="progress" /><Button id="report" hidden>Download startup report</Button></div></div>
				<p id="error" role="alert" hidden />
			</section>
			<aside hidden={setup} className="device-settings-panel" aria-label="Emulated device settings">
				<div className="session-heading"><h2>Device conditions</h2><p>Change how Android looks and what its apps see.</p></div>
				<div className="device-settings-section">
					<h3>Appearance</h3>
					<Field id="device-theme" label="Android theme"><NativeSelect id="device-theme" defaultValue="browser"><NativeSelectOption value="browser">Follow browser</NativeSelectOption><NativeSelectOption value="light">Light</NativeSelectOption><NativeSelectOption value="dark">Dark</NativeSelectOption></NativeSelect></Field>
				</div>
				<div className="device-settings-section">
					<h3>Date & time</h3>
					<p className="hint">Uses this browser’s current date, time and time zone. Resynchronizes during the session.</p>
					<output id="browser-clock" className="browser-clock" aria-label="Browser date, time and time zone" />
					<Button id="sync-clock" variant="outline" size="sm" disabled>Sync now</Button>
				</div>
				<div className="device-settings-section">
					<h3>Battery & power</h3>
					<Field id="battery-level" label="Battery level (%)"><Input id="battery-level" type="number" min="0" max="100" step="1" defaultValue="100" inputMode="numeric" /></Field>
					<Field id="battery-charging" label="Charging source"><NativeSelect id="battery-charging" defaultValue="none"><NativeSelectOption value="none">Unplugged</NativeSelectOption><NativeSelectOption value="usb">USB</NativeSelectOption><NativeSelectOption value="ac">AC charger</NativeSelectOption><NativeSelectOption value="wireless">Wireless charger</NativeSelectOption></NativeSelect></Field>
					<Field id="battery-saver" label="Battery saver"><NativeSelect id="battery-saver" defaultValue="off"><NativeSelectOption value="off">Off</NativeSelectOption><NativeSelectOption value="on">On</NativeSelectOption></NativeSelect></Field>
					<p className="hint">Simulated values, independent of your computer’s battery. Android may disable battery saver while charging. A 0% level may shut Android down.</p>
				</div>
				<p id="device-message" className="hint" role="status" aria-live="polite">Device settings apply when Android starts.</p>
			</aside>

		</main>
		<footer><span>Built on <a href="https://github.com/pithings/unkernel">unkernel</a>.</span><a href="./THIRD-PARTY.md">Licenses & attribution</a></footer>
	</>;
}
export function mountUI() {
	const root = document.getElementById('root');
	if (!root) throw new Error('Missing application root');
	const app = createRoot(root);
	flushSync(() => app.render(<App />));
	return () => app.unmount();
}
