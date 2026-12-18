-- Migration: 004_dispute_submissions.sql
-- Purpose: Durable record of payer dispute submissions accepted by POST /api/dispute, plus the
-- private Storage bucket holding the evidence files. Both are reachable through the service
-- role only: evidence can contain sensitive business documents.

create table if not exists public.dispute_submissions (
  reference_id text primary key,
  contract_id text not null,
  invoice_id numeric(20, 0) not null,
  payer text not null,
  reason text not null,
  evidence jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_dispute_submissions_invoice
  on public.dispute_submissions (contract_id, invoice_id);

alter table public.dispute_submissions enable row level security;
revoke all on table public.dispute_submissions from anon, authenticated;
grant all on table public.dispute_submissions to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('dispute-evidence', 'dispute-evidence', false, 10485760)
on conflict (id) do nothing;
