// Light mode (2026-12-28, see LIGHT-MODE.md): react-native-screens is only used by the full app's navigation,
// so it is not linked into the APK. Delete this file to link it again.
module.exports = {
  dependencies: {
    'react-native-screens': { platforms: { android: null } },
  },
};
