// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
type AndroidCommands = { exec: (command: string) => Promise<string>; android: string };

/** Wait for the app's drawn activity and input focus, not just its resumed state. */
export async function prepareAndroidSettings({ exec, android }: AndroidCommands): Promise<void> {
	await exec(`${android}am start -W -a android.settings.SETTINGS > /tmp/android-settings-warm
for i in $(seq 30); do
	${android}dumpsys -t 5 activity top > /tmp/android-settings-ready
	if grep -q 'ACTIVITY com.android.settings/' /tmp/android-settings-ready &&
	   grep -q 'View Hierarchy:' /tmp/android-settings-ready &&
	   ${android}dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -q 'com.android.settings/'; then exit 0; fi
	sleep .1
done
cat /tmp/android-settings-warm /tmp/android-settings-ready >&2
${android}dumpsys input >&2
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
	// Settings can expose its hierarchy before SystemUI publishes the navigation
	// bar's input window. An early click then hits a Settings row at the same y.
	await exec(`for i in $(seq 40); do
	${android}dumpsys input > /tmp/android-home-input-ready
	${android}dumpsys window windows > /tmp/android-home-window-ready
	if grep 'name=.*NavigationBar0' /tmp/android-home-input-ready | grep -Ev 'NOT_VISIBLE|NOT_TOUCHABLE' | grep -Fq 'touchableRegion=[' &&
	   sed -n '/WindowStateAnimator.*NavigationBar/,/mForceSeamlesslyRotate/p' /tmp/android-home-window-ready | grep -q 'mDrawState=HAS_DRAWN' &&
	   ${android}dumpsys -t 10 activity service com.android.systemui/.SystemUIService --list | grep -q 'Dump took'; then exit 0; fi
	sleep .2
done
cat /tmp/android-home-input-ready /tmp/android-home-window-ready >&2
echo 'Navigation bar is not ready to receive Home input' >&2; exit 1`);
	const settingsMs = performance.now() - started;
	const returning = performance.now();
	await home();
	await exec(`for i in $(seq 30); do
	if ${android}dumpsys activity activities | grep -q 'topResumedActivity.*com.android.launcher3/' &&
	   ${android}dumpsys input | sed -n '/^  FocusedWindows:/,/^  FocusRequests:/p' | grep -q 'com.android.launcher3/' &&
	   ${android}dumpsys -t 5 activity com.android.launcher3/.uioverrides.QuickstepLauncher | grep -q 'View Hierarchy:'; then exit 0; fi
	sleep .1
done
echo 'Android did not respond to the navigation-bar Home click' >&2; exit 1`);
	return { settingsMs, homeMs: performance.now() - returning };
}
