// Wraps app.json. Adds the Firebase config file to the Android build only when the owner has put it in
// place (android/google-services.json, from the Firebase console); prebuild fails if the key points at a
// missing file. With it, the standalone APK receives owner alarms through Firebase push even when closed.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const googleServices = path.join(__dirname, 'google-services.json');
  if (fs.existsSync(googleServices)) {
    config.android = { ...(config.android || {}), googleServicesFile: './google-services.json' };
  }
  return config;
};
