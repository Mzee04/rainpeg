create table if not exists rate_buckets (
  key text primary key,
  hits integer not null,
  reset_ms bigint not null
);
