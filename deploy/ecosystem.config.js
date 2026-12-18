// pm2 config for the Ubuntu server: the LinkedIn/core process (board API on 3000) and the Hirist worker (3002).
//   pm2 start deploy/ecosystem.config.js && pm2 save
// No build watcher here: deploys copy a fresh backend/dist and run `pm2 restart all`.
const path = require('path');
const backend = path.resolve(__dirname, '..', 'backend');
const common = {
  NODE_ENV: 'production',
  TZ: 'Asia/Kolkata', // session times and daily caps follow India time, not the server's clock
  DISPLAY: ':0', // the desktop session where the AutoApply Chrome runs
  HOST: '0.0.0.0', // the phone app on the LAN still needs it; it uses the API token
};

module.exports = {
  apps: [
    {
      name: 'autoapply-core',
      cwd: backend,
      script: 'dist/main.js',
      env: { ...common, AUTOAPPLY_ROLE: 'linkedin', PORT: '3000' },
      max_memory_restart: '1200M',
      restart_delay: 5000,
      out_file: path.resolve(__dirname, '..', 'logs', 'core.out.log'),
      error_file: path.resolve(__dirname, '..', 'logs', 'core.err.log'),
      time: true,
    },
    {
      name: 'autoapply-hirist',
      cwd: backend,
      script: 'dist/main.js',
      env: { ...common, AUTOAPPLY_ROLE: 'hirist', PORT: '3002', AUTOAPPLY_EVENT_RELAY: 'http://127.0.0.1:3000' },
      max_memory_restart: '800M',
      restart_delay: 5000,
      out_file: path.resolve(__dirname, '..', 'logs', 'hirist.out.log'),
      error_file: path.resolve(__dirname, '..', 'logs', 'hirist.err.log'),
      time: true,
    },
  ],
};
