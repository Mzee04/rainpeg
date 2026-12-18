alter table shifts add column if not exists session_id text;
alter table rpc_log add column if not exists session_id text;

create index if not exists shifts_session_idx on shifts (session_id, created_at desc);
create index if not exists rpc_log_session_idx on rpc_log (session_id, created_at desc);
