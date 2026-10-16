-- Runs once, when the Postgres volume is created. The header-mode server
-- (compose profile "header") keeps its own database next to the default one.
CREATE DATABASE acadus_header OWNER acadus;
