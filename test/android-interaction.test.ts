// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prepareAndroidInteraction, prepareAndroidSettings, resolveAndroidHome } from '../guest/android/interaction.ts';

test('Settings preparation returns to its main screen after a retained search activity', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'undroid-settings-search-'));
    try {
        await writeFile(join(directory, 'am'), `#!/bin/sh
case "$*" in *'-f 0x14000000'*) touch main-settings ;; esac
`, { mode: 0o755 });
        await writeFile(join(directory, 'dumpsys'), `#!/bin/sh
if [ -e main-settings ]; then app=com.android.settings/.Settings; else app=com.android.settings.intelligence/.search.SearchActivity; fi
case "$*" in
'-t 5 activity top') printf 'ACTIVITY %s\\n View Hierarchy:\\n' "$app" ;;
input) printf '  FocusedWindows:\\n    displayId=0, name=%s\\n  FocusRequests:\\n' "$app" ;;
*) exit 1 ;;
esac
`, { mode: 0o755 });
        await prepareAndroidSettings({ android: './', exec: async command => {
            const result = await promisify(execFile)('/bin/sh', ['-ec', command], { cwd: directory });
            return result.stdout;
        } });
        await access(join(directory, 'main-settings'));
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Home resolution accepts the image launcher after package-manager diagnostics', async () => {
	const component = await resolveAndroidHome({ android: 'nsenter -t 42 -m -p /system/bin/', exec: async command => {
		assert.equal(command, 'nsenter -t 42 -m -p /system/bin/cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME');
		return 'priority=0 preferredOrder=0 match=0x108000\norg.lineageos.launcher/.HomeActivity\n';
	} });
	assert.equal(component, 'org.lineageos.launcher/.HomeActivity');
});

test('Home resolution rejects missing launchers and shell syntax', async () => {
	for (const output of ['', 'No activity found', 'dev.home/.Home;reboot', "dev.home/.Home'", 'dev.home/Home Activity']) {
		await assert.rejects(resolveAndroidHome({ android: '', exec: async () => output }), /no resolvable Home/);
	}
});


test('Settings FallbackHome is not accepted as a ready stock launcher', async () => {
    await assert.rejects(resolveAndroidHome({ android: '', exec: async () => 'com.android.settings/.FallbackHome\n' }), /launcher is not ready/);
});

test('Home resolution waits through the temporary Settings fallback during user unlock', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'undroid-home-'));
    try {
        await writeFile(join(directory, 'cmd'), `#!/bin/sh
count=$(cat count 2>/dev/null || echo 0)
count=$((count + 1))
echo "$count" > count
if [ "$count" -lt 3 ]; then echo com.android.settings/.FallbackHome; else echo com.android.launcher3/.uioverrides.QuickstepLauncher; fi
`, { mode: 0o755 });
        const component = await resolveAndroidHome({ android: './', exec: async command => {
            const result = await promisify(execFile)('/bin/sh', ['-ec', command], { cwd: directory });
            return result.stdout;
        } });
        assert.equal(component, 'com.android.launcher3/.uioverrides.QuickstepLauncher');
    } finally { await rm(directory, { recursive: true, force: true }); }
});


test('navigation readiness exercises drawn and touchable Android navigation windows before Home', async () => {
    for (const [name, flags, draw, ready] of [
        ['NavigationBar0', 'NOT_FOCUSABLE', 'HAS_DRAWN', true],
        ['Taskbar', 'NOT_FOCUSABLE | TRUSTED_OVERLAY', 'HAS_DRAWN', true],
        ['Taskbar', 'NOT_TOUCHABLE', 'HAS_DRAWN', false],
        ['Taskbar', 'NOT_VISIBLE', 'HAS_DRAWN', false],
        ['Taskbar', 'NOT_FOCUSABLE', 'DRAW_PENDING', false],
    ]) {
        const directory = await mkdtemp(join(tmpdir(), 'undroid-navigation-'));
        let clicks = 0;
        try {
            await writeFile(join(directory, 'am'), '#!/bin/sh\ntouch settings-active\n', { mode: 0o755 });
            await writeFile(join(directory, 'cmd'), '#!/bin/sh\necho com.android.launcher3/.uioverrides.QuickstepLauncher\n', { mode: 0o755 });
            await writeFile(join(directory, 'date'), `#!/bin/sh
count=$(cat date-count 2>/dev/null || echo 0)
echo $((count + 1)) > date-count
case $count in 0) echo 0 ;; 1) echo 1 ;; *) echo 999 ;; esac
`, { mode: 0o755 });
            await writeFile(join(directory, 'dumpsys'), `#!/bin/sh
case "$*" in
input)
 if [ -e settings-active ]; then app=com.android.settings/.Settings; else app=com.android.launcher3/.uioverrides.QuickstepLauncher; fi
 printf '  FocusedWindows:\\n    displayId=0, name=%s\\n  FocusRequests:\\n' "$app"
 echo '  1: name=abc ${name}, inputConfig=${flags}, touchableRegion=[0,592][360,640]'
 ;;
'window windows')
 rm -f settings-active
 echo 'WindowStateAnimator{abc ${name}}:'
 echo '  mDrawState=${draw}'
 echo '  mForceSeamlesslyRotate=false'
 ;;
'-t 5 activity top')
 if [ ! -e provisioned ]; then rm -f settings-active; touch provisioned; fi
 if [ -e settings-active ]; then app=com.android.settings/.Settings; else app=com.android.launcher3/.uioverrides.QuickstepLauncher; fi
 printf 'ACTIVITY %s\\n View Hierarchy:\\n' "$app"
 ;;
'-t 10 activity service com.android.systemui/.SystemUIService --list') echo 'Dump took 1ms' ;;
'activity activities') echo 'topResumedActivity: com.android.launcher3/.uioverrides.QuickstepLauncher' ;;
'-t 5 activity com.android.launcher3/.uioverrides.QuickstepLauncher') echo ' View Hierarchy:' ;;
*) exit 1 ;;
esac
`, { mode: 0o755 });
            const interaction = prepareAndroidInteraction({
                android: './',
                exec: async command => (await promisify(execFile)('/bin/sh', ['-ec', command.replaceAll('/tmp/android-', `${directory}/android-`)], {
                    cwd: directory, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` },
                })).stdout,
                home: async () => {
                    assert.equal(await access(join(directory, 'settings-active')).then(() => true, () => false), true, 'Settings must still own input before the real Home click');
                    clicks++; await rm(join(directory, 'settings-active'));
                },
            });
            if (ready) {
                await interaction;
                assert.equal(clicks, 1, `${name} should receive Home after becoming ready`);
            } else {
                await assert.rejects(interaction, /Navigation bar is not ready/);
                assert.equal(clicks, 0, `${name} must not receive premature Home input`);
            }
        } finally { await rm(directory, { recursive: true, force: true }); }
    }
});
