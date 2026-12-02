
-- 2: emoji nas tarefas
alter table public.claudinha_tasks add column if not exists emoji text not null default '📌';
