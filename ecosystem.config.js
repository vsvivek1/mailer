// pm2 keeps the mailer running in the background and starts it again after a crash or restart.
//   npm install -g pm2
//   pm2 start ecosystem.config.js && pm2 save && pm2 startup   (run the line pm2 startup prints)
module.exports = {
  apps: [
    {
      name: "school-mailer",
      script: "mailer.js",
      cwd: __dirname,
      autorestart: true,
      restart_delay: 60000, // wait a minute before starting again (e.g. no internet)
      max_restarts: 1000,
      time: true, // timestamps in the log
    },
  ],
};
