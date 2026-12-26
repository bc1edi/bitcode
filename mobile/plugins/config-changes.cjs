// React Native reads a new text size only when the app comes back to the foreground, and keeps the old
// layout when the size and the density of the window change together, as on a foldable. For both, Android
// recreates the activity: the engine keeps the state and `useKeptRoute` opens the same screen again.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const LEFT_TO_ANDROID = ['fontScale', 'density'];

module.exports = (config) =>
  withAndroidManifest(config, (manifestConfig) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifestConfig.modResults);
    const declared = activity.$['android:configChanges'].split('|');
    activity.$['android:configChanges'] = declared.filter((change) => !LEFT_TO_ANDROID.includes(change)).join('|');
    return manifestConfig;
  });
