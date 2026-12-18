create table if not exists shifts (
  id text primary key,
  payment_hash text not null unique,
  payout_payment_hash text,
  status text not null,
  created_at text not null,
  payload text not null
);

create index if not exists shifts_created_idx on shifts (created_at desc);
create index if not exists shifts_payout_idx on shifts (payout_payment_hash);

create table if not exists rpc_log (
  id text primary key,
  created_at text not null,
  payload text not null
);

create index if not exists rpc_log_created_idx on rpc_log (created_at desc);

create table if not exists app_settings (
  key text primary key,
  value text not null
);

create table if not exists fiber_sandbox (
  id integer primary key,
  version integer not null,
  state text not null,
  constraint fiber_sandbox_singleton check (id = 1)
);
