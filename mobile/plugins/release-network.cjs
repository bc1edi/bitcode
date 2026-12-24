// Two network defaults of the generated project that a release must not keep.
//
// Android 7 and 8 allow cleartext traffic unless the manifest refuses it. The debug manifests of the
// template replace the value with "true", so Metro still works in development builds.
//
// The Gradle plugin of React Native writes the IPv4 address of the build computer into the resources
// of every build type, to find Metro. A release has no use for it.
const RELEASE_BLOCK = /\n([ \t]*)release[ \t]*\{(?=[^{}]*signingConfig)/;
const DEV_SERVER = 'resValue "string", "react_native_dev_server_ip", "localhost"';

function hideDevServerAddress(gradle) {
  if (gradle.includes(DEV_SERVER)) return gradle;
  if (!RELEASE_BLOCK.test(gradle)) throw new Error('the release block of android/app/build.gradle has changed');
  return gradle.replace(RELEASE_BLOCK, (block, indent) => `${block}\n${indent}    ${DEV_SERVER}`);
}

function refuseCleartext(application) {
  application.$['android:usesCleartextTraffic'] = 'false';
  return application;
}

module.exports = (config) => {
  // Loaded here so that the tests of the repository can read the functions without Expo installed.
  const { AndroidConfig, withAndroidManifest, withAppBuildGradle } = require('expo/config-plugins');
  const withManifest = withAndroidManifest(config, (manifestConfig) => {
    refuseCleartext(AndroidConfig.Manifest.getMainApplicationOrThrow(manifestConfig.modResults));
    return manifestConfig;
  });
  return withAppBuildGradle(withManifest, (gradleConfig) => {
    gradleConfig.modResults.contents = hideDevServerAddress(gradleConfig.modResults.contents);
    return gradleConfig;
  });
};
module.exports.hideDevServerAddress = hideDevServerAddress;
module.exports.refuseCleartext = refuseCleartext;
