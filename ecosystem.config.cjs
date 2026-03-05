module.exports = {
  apps: [
    {
      name: "fbauto",
      script: "index.ts",
      interpreter: "bun",
      watch: false,
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 10,
    },
  ],
};
