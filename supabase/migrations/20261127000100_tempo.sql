begin;

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (title !~ '^[[:space:]]|[[:space:]]$' and char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 10000),
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'in_review', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  due_date date,
  position numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);
create index tasks_position on public.tasks (user_id, status, position, id);
create index tasks_due on public.tasks (user_id, due_date);

create table public.team_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name !~ '^[[:space:]]|[[:space:]]$' and char_length(name) between 1 and 80),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create table public.labels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name !~ '^[[:space:]]|[[:space:]]$' and char_length(name) between 1 and 40),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create unique index labels_name on public.labels (user_id, lower(name));

create table public.task_assignees (
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  member_id uuid not null,
  primary key (user_id, task_id, member_id),
  foreign key (user_id, task_id) references public.tasks (user_id, id) on delete cascade,
  foreign key (user_id, member_id) references public.team_members (user_id, id) on delete cascade
);
create index assignees_member on public.task_assignees (user_id, member_id);
create table public.task_labels (
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  label_id uuid not null,
  primary key (user_id, task_id, label_id),
  foreign key (user_id, task_id) references public.tasks (user_id, id) on delete cascade,
  foreign key (user_id, label_id) references public.labels (user_id, id) on delete cascade
);
create index task_labels_label on public.task_labels (user_id, label_id);
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  body text not null check (body !~ '^[[:space:]]|[[:space:]]$' and char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, task_id) references public.tasks (user_id, id) on delete cascade
);
create index comments_task on public.comments (user_id, task_id, created_at, id);
create table public.task_dependencies (
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  prerequisite_id uuid not null,
  primary key (user_id, task_id, prerequisite_id),
  foreign key (user_id, task_id) references public.tasks (user_id, id) on delete cascade,
  foreign key (user_id, prerequisite_id) references public.tasks (user_id, id) on delete cascade,
  check (task_id <> prerequisite_id)
);
create index dependencies_prerequisite on public.task_dependencies (user_id, prerequisite_id);
create table public.task_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  event_type text not null check (event_type in ('created', 'edited', 'moved', 'deleted', 'assigned', 'unassigned', 'labeled', 'unlabeled', 'dependency_added', 'dependency_removed')),
  before_state jsonb check (pg_column_size(before_state) <= 65536),
  after_state jsonb check (pg_column_size(after_state) <= 65536),
  created_at timestamptz not null default now(),
  sequence bigint generated always as identity,
  unique (user_id, id)
);
create index activity_task on public.task_activity (user_id, task_id, sequence);

do $$
declare relation text;
begin
  foreach relation in array array['tasks', 'team_members', 'labels', 'task_assignees', 'task_labels', 'comments', 'task_dependencies', 'task_activity'] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from public, anon, authenticated', relation);
    execute format('grant select on public.%I to authenticated', relation);
    execute format('create policy own_select on public.%I for select to authenticated using ((select auth.uid()) = user_id)', relation);
  end loop;
  foreach relation in array array['team_members', 'labels', 'comments'] loop
    execute format('create policy own_insert on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', relation);
  end loop;
  foreach relation in array array['team_members', 'labels'] loop
    execute format('create policy own_update on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', relation);
    execute format('grant insert (user_id, name, color), update (name, color), delete on public.%I to authenticated', relation);
  end loop;
  foreach relation in array array['tasks', 'team_members', 'labels'] loop
    execute format('create policy own_delete on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', relation);
  end loop;
end;
$$;
grant delete on public.tasks to authenticated;
grant insert (user_id, task_id, body) on public.comments to authenticated;

create function public.tempo_touch_task() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new is distinct from old then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
create trigger touch_task before update on public.tasks for each row execute function public.tempo_touch_task();

create function public.tempo_log_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  entry_before jsonb;
  entry_after jsonb;
  entry_event text;
  entry_user uuid;
  entry_task uuid;
begin
  if tg_op <> 'INSERT' then entry_before := to_jsonb(old) - 'user_id'; end if;
  if tg_op <> 'DELETE' then entry_after := to_jsonb(new) - 'user_id'; end if;
  entry_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  if tg_table_name = 'tasks' then
    entry_task := case when tg_op = 'DELETE' then old.id else new.id end;
    if tg_op = 'UPDATE' and (entry_before - 'updated_at' - 'position') is not distinct from (entry_after - 'updated_at' - 'position')
      and current_setting('tempo.moving_task', true) is distinct from entry_task::text then
      return null;
    end if;
    if entry_before is not distinct from entry_after then return null; end if;
    entry_event := case when tg_op = 'INSERT' then 'created'
      when tg_op = 'DELETE' then 'deleted'
      when old.status <> new.status or old.position <> new.position then 'moved'
      else 'edited' end;
  else
    entry_task := case when tg_op = 'DELETE' then old.task_id else new.task_id end;
    entry_event := case tg_table_name
      when 'task_assignees' then case when tg_op = 'INSERT' then 'assigned' else 'unassigned' end
      when 'task_labels' then case when tg_op = 'INSERT' then 'labeled' else 'unlabeled' end
      when 'task_dependencies' then case when tg_op = 'INSERT' then 'dependency_added' else 'dependency_removed' end end;
  end if;
  if exists (select 1 from auth.users where id = entry_user) then
    insert into public.task_activity (user_id, task_id, event_type, before_state, after_state)
      values (entry_user, entry_task, entry_event, entry_before, entry_after);
  end if;
  return null;
end;
$$;
create trigger log_tasks after insert or update or delete on public.tasks for each row execute function public.tempo_log_activity();
create trigger log_assignees after insert or delete on public.task_assignees for each row execute function public.tempo_log_activity();
create trigger log_labels after insert or delete on public.task_labels for each row execute function public.tempo_log_activity();
create trigger log_dependencies after insert or delete on public.task_dependencies for each row execute function public.tempo_log_activity();

create function public.tempo_save_task(target uuid, draft jsonb, members uuid[], labels uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  saved_id uuid;
  destination text := draft->>'status';
  next_position numeric;
begin
  if owner_id is null then raise exception 'Sign in first'; end if;
  if members is null or labels is null then raise exception 'Pass assignment and label arrays'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select coalesce(max(position), 0) + 1024 into next_position from public.tasks where user_id = owner_id and status = destination;
  if target is null then
    insert into public.tasks (user_id, title, description, status, priority, due_date, position)
    values (owner_id, btrim(draft->>'title'), draft->>'description', destination, draft->>'priority', (draft->>'due_date')::date, next_position)
    returning id into saved_id;
  else
    update public.tasks
    set title = btrim(draft->>'title'), description = draft->>'description', status = destination,
      priority = draft->>'priority', due_date = (draft->>'due_date')::date,
      position = case when status = destination then position else next_position end
    where user_id = owner_id and id = target
    returning id into saved_id;
    if saved_id is null then raise exception 'Task unavailable'; end if;
  end if;
  delete from public.task_assignees where user_id = owner_id and task_id = saved_id and not (member_id = any(members));
  insert into public.task_assignees select owner_id, saved_id, id from unnest(members) as id on conflict do nothing;
  delete from public.task_labels where user_id = owner_id and task_id = saved_id and not (label_id = any(labels));
  insert into public.task_labels select owner_id, saved_id, id from unnest(labels) as id on conflict do nothing;
  return saved_id;
end;
$$;

create function public.tempo_move_task(target uuid, destination text, before_task uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  current_task public.tasks;
  ordered uuid[];
  insert_at integer;
  lower_position numeric;
  upper_position numeric;
begin
  if owner_id is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select * into current_task from public.tasks where user_id = owner_id and id = target for update;
  if not found then raise exception 'Task unavailable'; end if;
  if destination is null or destination not in ('todo', 'in_progress', 'in_review', 'done') then raise exception 'Invalid status'; end if;
  if before_task = target then raise exception 'Choose another drop target'; end if;
  select coalesce(array_agg(id order by position, id), '{}') into ordered
  from public.tasks where user_id = owner_id and status = destination and id <> target;
  insert_at := case when before_task is null then cardinality(ordered) + 1 else array_position(ordered, before_task) end;
  if insert_at is null then raise exception 'Drop target unavailable'; end if;
  if current_task.status = destination and (
    select count(*) from public.tasks where user_id = owner_id and status = destination
      and (position, id) < (current_task.position, target)
  ) = insert_at - 1 then return; end if;
  select position into lower_position from public.tasks where user_id = owner_id and id = ordered[insert_at - 1];
  select position into upper_position from public.tasks where user_id = owner_id and id = ordered[insert_at];
  if upper_position - lower_position < 0.000001 then
    update public.tasks as task set position = ranked.ordinality * 1024
    from unnest(ordered) with ordinality as ranked(id, ordinality)
    where task.user_id = owner_id and task.id = ranked.id;
    lower_position := (insert_at - 1) * 1024;
    upper_position := insert_at * 1024;
  end if;
  perform set_config('tempo.moving_task', target::text, true);
  update public.tasks set status = destination, position = case
    when upper_position is null then coalesce(lower_position, 0) + 1024
    when lower_position is null then upper_position - 1024
    else (lower_position + upper_position) / 2 end
  where user_id = owner_id and id = target;
  perform set_config('tempo.moving_task', '', true);
end;
$$;

create function public.tempo_dependency(target uuid, prerequisite uuid, add_edge boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in first'; end if;
  if target is null or prerequisite is null or target = prerequisite then raise exception 'Choose two different tasks'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  if (select count(*) from public.tasks where user_id = owner_id and id in (target, prerequisite)) <> 2 then
    raise exception 'Task unavailable';
  end if;
  if add_edge then
    if exists (select 1 from public.task_dependencies where user_id = owner_id and task_id = target and prerequisite_id = prerequisite) then
      raise exception 'That prerequisite is already linked';
    end if;
    if exists (
      with recursive downstream(id) as (
        select target
        union
        select edge.task_id from public.task_dependencies edge join downstream on downstream.id = edge.prerequisite_id
        where edge.user_id = owner_id
      )
      select 1 from downstream where id = prerequisite
    ) then raise exception 'That prerequisite would create a cycle'; end if;
    insert into public.task_dependencies values (owner_id, target, prerequisite);
  else
    delete from public.task_dependencies where user_id = owner_id and task_id = target and prerequisite_id = prerequisite;
  end if;
end;
$$;

create function public.tempo_comment_counts() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(task_id, total), '{}'::jsonb)
  from (select task_id, count(*) as total from public.comments where user_id = (select auth.uid()) group by task_id) counts;
$$;

revoke all on function public.tempo_touch_task(), public.tempo_log_activity(),
  public.tempo_save_task(uuid, jsonb, uuid[], uuid[]), public.tempo_move_task(uuid, text, uuid),
  public.tempo_dependency(uuid, uuid, boolean), public.tempo_comment_counts() from public, anon, authenticated;
grant execute on function public.tempo_save_task(uuid, jsonb, uuid[], uuid[]), public.tempo_move_task(uuid, text, uuid),
  public.tempo_dependency(uuid, uuid, boolean), public.tempo_comment_counts() to authenticated;

commit;
