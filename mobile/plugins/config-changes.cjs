// Without these Android recreates the activity, and the open screen is lost, when the text or
// display size changes. React Native lays the screen out again by itself.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const HANDLED = ['fontScale', 'density'];

module.exports = (config) =>
  withAndroidManifest(config, (manifestConfig) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifestConfig.modResults);
    const declared = activity.$['android:configChanges'].split('|');
    activity.$['android:configChanges'] = [...new Set([...declared, ...HANDLED])].join('|');
    return manifestConfig;
  });
