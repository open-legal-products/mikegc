-- Migration date: 2026-12-24
-- The Horizon Scanning update a message's pill named, shown with the message
-- and read by the assistant each turn.
alter table public.chat_messages add column if not exists horizon jsonb;
