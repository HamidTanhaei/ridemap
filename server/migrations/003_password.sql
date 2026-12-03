-- Users pick their own password (replaces the shown-once recovery code for new accounts)
alter table users add column if not exists password_hash text;
