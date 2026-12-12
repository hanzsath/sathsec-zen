// This setup is only used by database-free unit tests. Force safe values before
// application modules load dotenv; never inherit .env's production URLs/origins.
Object.assign(process.env, {
  NODE_ENV: 'test',
  APP_ORIGIN: 'http://localhost:5174',
  FRONTEND_ORIGIN: 'http://localhost:5174',
  TRUSTED_ORIGINS: 'http://localhost:5174',
  COOKIE_SECURE: 'false',
  DATABASE_URL: 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test',
  DIRECT_URL: 'postgresql://unit-test:unit-test@127.0.0.1:1/unit_test',
});
