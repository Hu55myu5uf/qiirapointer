/**
 * Android build settings for Pointer (applied when the native project is generated):
 *  - No phone backups of app data (sign-in data is not copied to cloud backups or a new phone).
 *  - Only encrypted (HTTPS) connections.
 *  - The main screen may float as a picture-in-picture window (video calls).
 */
const { withAndroidManifest, withDangerousMod, withGradleProperties } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const RULES_NAME = 'pointer_data_extraction_rules';
// Android 12+: nothing is backed up to the cloud or moved to another device
const RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </device-transfer>
</data-extraction-rules>
`;

// Picture-in-picture resizes the screen; these changes must not restart the app
const PIP_CONFIG_CHANGES = ['screenSize', 'smallestScreenSize', 'screenLayout', 'orientation'];

function withManifest(config) {
    return withAndroidManifest(config, cfg => {
        const manifest = cfg.modResults.manifest;
        manifest.$ = manifest.$ || {};
        if (!manifest.$['xmlns:tools']) manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

        const app = manifest.application && manifest.application[0];
        if (!app) throw new Error('withAndroidCallsAndSecurity: no <application> in AndroidManifest.xml');
        app.$ = app.$ || {};
        app.$['android:allowBackup'] = 'false';
        app.$['android:fullBackupContent'] = 'false';
        app.$['android:dataExtractionRules'] = `@xml/${RULES_NAME}`;
        app.$['android:usesCleartextTraffic'] = 'false';
        // Libraries must not switch backups or plain-HTTP back on
        const replace = new Set(String(app.$['tools:replace'] || '').split(',').map(s => s.trim()).filter(Boolean));
        ['android:allowBackup', 'android:fullBackupContent', 'android:dataExtractionRules', 'android:usesCleartextTraffic'].forEach(a => replace.add(a));
        app.$['tools:replace'] = [...replace].join(',');

        const main = (app.activity || []).find(a => a.$ && a.$['android:name'] === '.MainActivity');
        if (!main) throw new Error('withAndroidCallsAndSecurity: MainActivity not found');
        main.$['android:supportsPictureInPicture'] = 'true';
        main.$['android:resizeableActivity'] = 'true';
        const changes = new Set(String(main.$['android:configChanges'] || '').split('|').map(s => s.trim()).filter(Boolean));
        PIP_CONFIG_CHANGES.forEach(c => changes.add(c));
        main.$['android:configChanges'] = [...changes].join('|');
        return cfg;
    });
}

function withRulesFile(config) {
    return withDangerousMod(config, ['android', async cfg => {
        const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${RULES_NAME}.xml`), RULES_XML);
        return cfg;
    }]);
}

// The EAS build machine gives Gradle 4 GB. Without a cap, the Kotlin compiler
// starts its own process that can also grow to 4 GB, and the machine kills the
// build ("Gradle build daemon disappeared"). Cap the Kotlin process at 2 GB.
function withBuildMemory(config) {
    return withGradleProperties(config, cfg => {
        const set = (key, value) => {
            cfg.modResults = cfg.modResults.filter(i => !(i.type === 'property' && i.key === key));
            cfg.modResults.push({ type: 'property', key, value });
        };
        set('kotlin.daemon.jvmargs', '-Xmx2g -XX:MaxMetaspaceSize=512m');
        return cfg;
    });
}

module.exports = function withAndroidCallsAndSecurity(config) {
    return withBuildMemory(withRulesFile(withManifest(config)));
};
