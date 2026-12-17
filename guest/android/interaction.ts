// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
type AndroidCommands = { exec: (command: string) => Promise<string>; android: string };

/** Wait for the app's drawn activity and input focus, not just its resumed state. */
export async function prepareAndroidSettings({ exec, android }: AndroidCommands): Promise<void> {
	await exec(`${android}am start -W -f 0x14000000 -a android.settings.SETTINGS > /tmp/android-settings-warm
for i in $(seq 30); do
	${android}dumpsys -t 5 activity top > /tmp/android-settings-ready
	${android}dumpsys input > /tmp/android-settings-input-ready
	if grep -q 'ACTIVITY com.android.settings/' /tmp/android-settings-ready &&
	   grep -q 'View Hierarchy:' /tmp/android-settings-ready &&
	   sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' /tmp/android-settings-input-ready | grep -q 'com.android.settings/'; then exit 0; fi
	if ! sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' /tmp/android-settings-input-ready | grep -q 'com.android.settings/'; then
		${android}am start -W -f 0x14000000 -a android.settings.SETTINGS > /tmp/android-settings-warm
	fi
	sleep .1
done
head -40 /tmp/android-settings-warm >&2
grep -E 'ACTIVITY|View Hierarchy:|mResumedActivity|topResumedActivity' /tmp/android-settings-ready | head -40 >&2
sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' /tmp/android-settings-input-ready >&2
echo 'Settings did not finish preparing its UI' >&2; exit 1`);
}

/** Exercise app rendering and the real compositor input path before offering a session. */
export async function prepareAndroidInteraction({ exec, android, home }: {
	exec: (command: string) => Promise<string>;
	android: string;
	home: () => void | Promise<void>;
}): Promise<{ settingsMs: number; homeMs: number }> {
	const started = performance.now();
	await prepareAndroidSettings({ exec, android });
	// Android 17 Quickstep owns the navigation window as Taskbar.
	// Wait for its drawn input window before a click can reach Home.
	await exec(`deadline=$(( $(date +%s) + 90 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
	${android}dumpsys input > /tmp/android-home-input-ready
	${android}dumpsys window windows > /tmp/android-home-window-ready
	if grep -E 'name=.*(NavigationBar[0-9]*|Taskbar)(,| |$)' /tmp/android-home-input-ready | grep -Ev 'NOT_VISIBLE|NOT_TOUCHABLE' | grep -Fq 'touchableRegion=[' &&
	   sed -En '/WindowStateAnimator.*(NavigationBar|Taskbar)/,/mForceSeamlesslyRotate/p' /tmp/android-home-window-ready | grep -q 'mDrawState=HAS_DRAWN' &&
	   ${android}dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list | grep -q 'Dump took'; then exit 0; fi
	sleep .2
done
grep -E 'NavigationBar|FocusedWindows|touchableRegion|inputConfig' /tmp/android-home-input-ready | head -40 >&2
sed -En '/WindowStateAnimator.*(NavigationBar|Taskbar)/,/mForceSeamlesslyRotate/p' /tmp/android-home-window-ready | head -80 >&2
echo 'Navigation bar is not ready to receive Home input' >&2; exit 1`);
	// Late provisioning may have brought Home forward while navigation prepared.
	await prepareAndroidSettings({ exec, android });
	const settingsMs = performance.now() - started;
	const returning = performance.now();
	const component = await resolveAndroidHome({ exec, android });
	const homePackage = component.split('/')[0]!;
	await home();
	await exec(`for i in $(seq 30); do
	if ${android}dumpsys activity activities | grep 'topResumedActivity' | grep -Fq '${homePackage}/' &&
	   ${android}dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -Fq '${homePackage}/' &&
	   ${android}dumpsys -t 5 activity ${component} | grep -q 'View Hierarchy:'; then exit 0; fi
	sleep .1
done
echo 'Android did not respond to the navigation-bar Home click' >&2; exit 1`);
	return { settingsMs, homeMs: performance.now() - returning };
}

/** Resolve the image's launcher rather than assuming a release-specific class name. */
export async function resolveAndroidHome({ exec, android }: AndroidCommands): Promise<string> {
	const query = `${android}cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME`;
	let output = await exec(query);
	if (/com\.android\.settings\/[^\n]*FallbackHome\s*$/.test(output)) {
		output = await exec(`for i in $(seq 180); do
 component=$(${query} | tail -1)
 case "$component" in
 com.android.settings/*FallbackHome) sleep .5 ;;
 *) printf '%s\\n' "$component"; exit 0 ;;
 esac
done
echo 'Android stock launcher is not ready' >&2; exit 1`);
	}
	const component = output.trim().split('\n').at(-1) ?? '';
	if (!/^[\w.]+\/[\w.$]+$/.test(component)) throw new Error('Android has no resolvable Home activity');
	if (component.startsWith('com.android.settings/') && component.endsWith('FallbackHome')) throw new Error('Android stock launcher is not ready');
	return component;
}
