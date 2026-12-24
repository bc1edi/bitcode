// Without it Android recreates the activity, and the open screen is lost, when the text size changes.
// `density` is left to Android: handled here, React Native keeps the old layout when the size and the
// density of the window change together, as on a foldable.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const HANDLED = ['fontScale'];

module.exports = (config) =>
  withAndroidManifest(config, (manifestConfig) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifestConfig.modResults);
    const declared = activity.$['android:configChanges'].split('|');
    activity.$['android:configChanges'] = [...new Set([...declared, ...HANDLED])].join('|');
    return manifestConfig;
  });
