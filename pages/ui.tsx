// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ArrowDownToLine, ArrowUpRight, Box, CircleHelp, Cpu, Battery, Clock3, SunMoon, Expand, Code2, Globe2, HardDrive, Link2, Play, Settings2, ShieldCheck, Smartphone, Square, Upload } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './components/ui/accordion';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogTitle, AlertDialogDescription } from './components/ui/alert-dialog';
import { chooseFallback, fallbackIsOpen, subscribeFallback } from './graphics-fallback';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { NativeSelect, NativeSelectOption } from './components/ui/native-select';
import { Progress } from './components/ui/progress';
import { Separator } from './components/ui/separator';
import { Textarea } from './components/ui/textarea';
import { Welcome, PerformancePresets, LaunchAction, LocalWispHelp } from './welcome';
import { sessionScreen, subscribeSessionScreen } from './session-screen';
import { bootProgress, subscribeBootProgress } from './progress';

function Section({ value, icon, title, children, badge, hidden }: { value: string; icon: ReactNode; title: string; children: ReactNode; badge?: ReactNode; hidden?: boolean }) {
	return <AccordionItem value={value} hidden={hidden}>
		<AccordionTrigger className="px-0 py-4 hover:no-underline"><span className="flex items-center gap-2.5">{icon}{title}</span>{badge}</AccordionTrigger>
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
function GraphicsFallbackDialog() {
	const open = useSyncExternalStore(subscribeFallback, fallbackIsOpen);
	return <AlertDialog open={open} onOpenChange={next => { if (!next) chooseFallback('cancel'); }}>
		<AlertDialogContent>
			<AlertDialogTitle>WebGL2 is unavailable</AlertDialogTitle>
			<AlertDialogDescription>Android can run with software graphics, but it may be noticeably slower. You can change the graphics mode or disable automatic fallback in Device settings.</AlertDialogDescription>
			<div className="flex flex-wrap justify-end gap-2">
				<AlertDialogCancel asChild><Button variant="outline" onClick={() => chooseFallback('cancel')}>Cancel</Button></AlertDialogCancel>
				<AlertDialogAction asChild><Button onClick={() => chooseFallback('software')}>Use software graphics</Button></AlertDialogAction>
			</div>
			<Button variant="ghost" size="sm" className="justify-self-start text-muted-foreground" onClick={() => chooseFallback('disable')}>Disable automatic fallback</Button>
		</AlertDialogContent>
	</AlertDialog>;
}
function App() {
	const setup = useSyncExternalStore(subscribeSessionScreen, sessionScreen) === 'setup';
	return <>
		<GraphicsFallbackDialog />
		<header className="site-header">
			<a className="brand" href="./" aria-label="Undroid home"><span className="brand-mark"><Smartphone className="size-5" /></span>Undroid<span className="brand-caption">Android in your browser</span></a>
			<Button asChild variant="ghost" size="sm"><a href="https://github.com/michidk/undroid"><Code2 />View source<ArrowUpRight /></a></Button>
		</header>
		<main className={`workspace${setup ? ' setup-layout' : ''}`} aria-label={setup ? 'Set up Android' : 'Android workspace'}>
			<h1 className="sr-only" hidden={setup}>Android workspace</h1>
			<Welcome hidden={!setup} />
			<aside className="panel" aria-label="Session controls">
				<div className="session-controls">
					<div className="session-heading"><div className="flex items-center justify-between gap-3"><h2>{setup ? 'Set up your Android' : 'Your session'}</h2><Badge variant="secondary" className="gap-1.5"><span className="size-1.5 rounded-full bg-primary" />Android 13</Badge></div><p>{setup ? 'Choose a profile, then make it yours.' : 'Install an app. Make it yours.'}</p><div className="session-specs"><span><Cpu className="size-3.5" />ARM64</span><span>2 GiB RAM</span><output id="display-size">360 × 640</output></div></div>
					<div hidden={!setup}><PerformancePresets /></div>
					<Accordion type="multiple" defaultValue={['apps']}>
						<Section hidden={setup} value="apps" icon={<Box className="size-4 text-muted-foreground" />} title="Install an app">
							<p className="hint">Try an ARM64 or universal APK.</p>
							<div className="rounded-lg border border-dashed bg-muted/30 p-3.5"><Label htmlFor="apk-file" className="mb-1.5 flex items-center gap-2"><Upload className="size-4 text-primary" />Upload an APK</Label><p className="mb-3 text-xs text-muted-foreground">Install an app from your device.</p><Input id="apk-file" type="file" accept=".apk,application/vnd.android.package-archive" className="cursor-pointer bg-background text-xs file:mr-2 file:text-xs" /></div>
							<div className="flex items-center gap-3"><Separator className="flex-1" /><span className="text-xs text-muted-foreground">or use a link</span><Separator className="flex-1" /></div>
							<form id="apk-form" className="space-y-3"><Field id="apk-url" label="APK URL"><Input id="apk-url" type="url" placeholder="https://example.com/app.apk" autoComplete="off" spellCheck={false} /></Field><div className="flex flex-wrap gap-2"><Button id="install-url" type="submit" size="sm"><ArrowDownToLine />Install link</Button><Button id="share-apk" type="button" variant="outline" size="sm"><Link2 />Copy app link</Button></div></form>
							<Separator />
							<div className="flex flex-wrap gap-2"><Button id="fdroid" type="button" variant="secondary" size="sm">Try F-Droid<ArrowUpRight /></Button><Button id="android-apps" type="button" variant="outline" size="sm" disabled>Show apps</Button></div>
							<p id="apk-message" className="hint" role="status" aria-live="polite">Start Android to install an app. APK links need internet.</p>
						</Section>
						<Section value="device" icon={<Settings2 className="size-4 text-muted-foreground" />} title={setup ? 'Advanced settings' : 'Device settings'}>
							<div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">System image</span><span>Android 13 · ARM64</span></div>
							<Field id="cpu-mode" label="CPU cores"><NativeSelect id="cpu-mode" defaultValue="2"><NativeSelectOption value="1">1 core</NativeSelectOption><NativeSelectOption value="2">2 cores</NativeSelectOption><NativeSelectOption value="4">4 cores</NativeSelectOption></NativeSelect></Field>
							<Field id="display-mode" label="Display size"><NativeSelect id="display-mode"><NativeSelectOption value="standard">360 × 640</NativeSelectOption><NativeSelectOption value="small">240 × 426 · fewer pixels</NativeSelectOption></NativeSelect></Field>
							<Field id="graphics-mode" label="Graphics"><NativeSelect id="graphics-mode" defaultValue="webgl"><NativeSelectOption value="webgl">WebGL · default</NativeSelectOption><NativeSelectOption value="software">Software</NativeSelectOption></NativeSelect></Field>
							<p id="graphics-message" className="hint" role="status">WebGL is on by default. You can turn it off using the Graphics setting. Hardware acceleration depends on your browser.</p>
							<div className="space-y-2"><Label htmlFor="graphics-fallback" className="flex items-center gap-2"><Input id="graphics-fallback" type="checkbox" defaultChecked className="size-4 accent-primary shadow-none" />Allow software fallback</Label><p className="hint">If WebGL2 is unavailable, ask before using software graphics. Turning this off stops startup instead.</p></div>
							<Field id="compile-mode" label="Prepare built-in apps"><NativeSelect id="compile-mode"><NativeSelectOption value="off">Standard startup</NativeSelectOption><NativeSelectOption value="speed">Compile Settings, Launcher and SystemUI</NativeSelectOption></NativeSelect></Field>
							<p id="performance-message" className="hint">Changing settings initializes Android again. App preparation can take tens of minutes; use at least 2 cores. Later software launches can reuse the saved startup.</p>
						</Section>
						<Section value="network" icon={<Globe2 className="size-4 text-muted-foreground" />} title="Internet connection" badge={<Badge id="network-badge" variant="outline" className="ml-auto">WISP</Badge>}>
							<p className="hint">Shared public relays can be slow. You can use your own relay, run one locally, or launch offline.</p>
							<form id="network-form" className="space-y-4"><Field id="network-mode" label="Connection"><NativeSelect id="network-mode"><NativeSelectOption value="wisp">Internet through WISP</NativeSelectOption><NativeSelectOption value="offline">Offline</NativeSelectOption></NativeSelect></Field>
								<div id="relay-fields" className="space-y-2"><Label htmlFor="relays">WISP relays</Label><Textarea id="relays" rows={3} spellCheck={false} autoComplete="off" autoCapitalize="none" aria-describedby="relay-note" className="font-mono text-xs" /><p id="relay-note" className="hint">One URL per line. Relays carry your Android traffic. Use a relay you trust or host your own.</p></div>
								<div className="flex flex-wrap gap-2"><Button type="submit" size="sm">Save settings</Button><Button id="share" type="button" variant="outline" size="sm"><Link2 />Copy session link</Button></div><p id="network-message" className="hint" role="status" aria-live="polite" />
							<LocalWispHelp /></form>
						</Section>
						<Section hidden={setup} value="startup" icon={<HardDrive className="size-4 text-muted-foreground" />} title="Saved startup"><p id="cache-message" className="hint">The first launch initializes Android. Saved startup and downloaded system files can make later launches faster on this device.</p><Button id="clear-startup" type="button" variant="outline" size="sm">Clear saved startup</Button></Section>
						<Section hidden={setup} value="help" icon={<CircleHelp className="size-4 text-muted-foreground" />} title="Help & compatibility"><p className="hint">Use a current Chrome or Chromium browser with WebAssembly JSPI. The first visit may reload once to enable browser isolation.</p><p className="hint">Android startup can take several minutes. Keep this tab visible. Software graphics can still freeze or respond slowly.</p><p className="hint">Split APK bundles and Google Play services are not included. An ?apk= link installs its APK after startup.</p></Section>
					</Accordion>
					<div hidden={!setup}><LaunchAction /></div>
				</div>
				<p hidden={setup} className="mt-3 flex items-start gap-2 px-1 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" />Stopping discards installed apps and session changes.</p>
			</aside>
			<section hidden={setup} className="device-area" aria-label="Android virtual machine">
				<div className="device-toolbar"><Button id="configure-session" variant="ghost" size="sm"><Settings2 />Setup</Button><div className="flex gap-2"><Button id="start"><Play className="fill-current" />Start Android</Button><Button id="stop" variant="outline" disabled><Square />Stop</Button></div><Button id="fullscreen" variant="ghost" size="icon" aria-label="Open Android display fullscreen" title="Fullscreen"><Expand /></Button></div>
				<div className="device-status"><span id="light" className="light" /><span id="status" role="status" aria-live="polite">Ready to start</span></div>
				<div className="stage" id="stage"><div className="device-frame"><div id="display" aria-label="Interactive Android display" /><p id="placeholder"><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M14 17 9 9m25 8 5-8M9 29a15 15 0 0 1 30 0v8H9v-8Z" stroke="currentColor" strokeWidth="2.5" /><circle cx="17" cy="27" r="2" fill="currentColor" /><circle cx="31" cy="27" r="2" fill="currentColor" /></svg><strong>Your Android.<br />Right here.</strong><span>Start a session and make yourself at home.</span></p></div></div>
				<div id="startup-progress" className="boot-progress"><ol id="boot-phases" className="boot-phases" aria-label="Startup stages" hidden>{['Browser', 'Linux', 'Display', 'Android', 'Launcher'].map(name => <li key={name}>{name}</li>)}</ol><StartupProgress /><span id="download-detail" /><div hidden><span id="progress" /><Button id="report" hidden>Download startup report</Button></div></div>
				<p id="error" role="alert" hidden />
			</section>
			<aside hidden={setup} className="device-settings-panel" aria-label="Emulated device settings">
				<div className="session-heading"><h2>Device conditions</h2><p>Change how Android looks and what its apps see.</p></div>
				<div className="device-settings-section">
					<h3><SunMoon className="size-4" />Appearance</h3>
					<Field id="device-theme" label="Android theme"><NativeSelect id="device-theme" defaultValue="browser"><NativeSelectOption value="browser">Follow browser</NativeSelectOption><NativeSelectOption value="light">Light</NativeSelectOption><NativeSelectOption value="dark">Dark</NativeSelectOption></NativeSelect></Field>
				</div>
				<div className="device-settings-section">
					<h3><Clock3 className="size-4" />Date & time</h3>
					<p className="hint">Uses this browser’s current date, time and time zone. Resynchronizes during the session.</p>
					<output id="browser-clock" className="browser-clock" aria-label="Browser date, time and time zone" />
					<Button id="sync-clock" variant="outline" size="sm" disabled>Sync now</Button>
				</div>
				<div className="device-settings-section">
					<h3><Battery className="size-4" />Battery & power</h3>
					<Field id="battery-level" label="Battery level (%)"><Input id="battery-level" type="number" min="0" max="100" step="1" defaultValue="100" inputMode="numeric" /></Field>
					<Field id="battery-charging" label="Charging source"><NativeSelect id="battery-charging" defaultValue="none"><NativeSelectOption value="none">Unplugged</NativeSelectOption><NativeSelectOption value="usb">USB</NativeSelectOption><NativeSelectOption value="ac">AC charger</NativeSelectOption><NativeSelectOption value="wireless">Wireless charger</NativeSelectOption></NativeSelect></Field>
					<Field id="battery-saver" label="Battery saver"><NativeSelect id="battery-saver" defaultValue="off"><NativeSelectOption value="off">Off</NativeSelectOption><NativeSelectOption value="on">On</NativeSelectOption></NativeSelect></Field>
					<p className="hint">Simulated values, independent of your computer’s battery. Android may disable battery saver while charging. A 0% level may shut Android down.</p>
				</div>
				<p id="device-message" className="hint" role="status" aria-live="polite">Device settings apply when Android starts.</p>
			</aside>

		</main>
		<footer><span>Built on <a href="https://github.com/pithings/unkernel">unkernel</a>.</span><a href="./THIRD-PARTY.md">Licenses & attribution<ArrowUpRight className="size-3" /></a></footer>
	</>;
}
export function mountUI() {
	const root = document.getElementById('root');
	if (!root) throw new Error('Missing application root');
	const app = createRoot(root);
	flushSync(() => app.render(<App />));
	return () => app.unmount();
}
