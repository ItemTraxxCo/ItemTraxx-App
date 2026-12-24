-- Only the authenticated broker may read or write a layout.
create table public.admin_layouts (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  collapsed boolean not null default false,
  shortcuts text[] check (cardinality(shortcuts) <= 4),
  primary key (workspace_id, profile_id)
);
alter table public.admin_layouts enable row level security;
revoke all on public.admin_layouts from public, anon, authenticated;
grant select, insert, update, delete on public.admin_layouts to service_role;
