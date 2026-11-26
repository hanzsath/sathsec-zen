\getenv app_password ZEN_APP_PASSWORD
\getenv migrator_password ZEN_MIGRATOR_PASSWORD
SELECT format('CREATE ROLE sathsec_zen_migrator LOGIN PASSWORD %L', :'migrator_password') \gexec
SELECT format('CREATE ROLE sathsec_zen_app LOGIN PASSWORD %L', :'app_password') \gexec
GRANT CONNECT ON DATABASE sathsec_zen TO sathsec_zen_migrator, sathsec_zen_app;
REVOKE ALL ON DATABASE sathsec_zen FROM PUBLIC;
\connect sathsec_zen
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO sathsec_zen_migrator;
GRANT USAGE ON SCHEMA public TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sathsec_zen_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sathsec_zen_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sathsec_zen_app;
