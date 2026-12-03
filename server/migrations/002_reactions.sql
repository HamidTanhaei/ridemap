-- Redesigned reaction picker: fire / power / trophy / love (old kinds stay valid for older app versions)
alter table cheers drop constraint if exists cheers_reaction_check;
alter table cheers add constraint cheers_reaction_check
  check (reaction in ('fire', 'power', 'trophy', 'love', 'party', 'clap', 'rocket'));
create index if not exists inbox_nudge_idx on inbox (user_id, kind) where kind = 'nudge';
