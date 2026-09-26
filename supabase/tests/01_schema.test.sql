begin;
select plan(8);

select is(
  (select count(*)::int
   from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('platform','identity','geo','org','catalog','commerce','logistics','fleet','pricing','finance','engagement')
     and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0,
  'every application table has row level security enabled'
);

select is(
  (select count(*)::int
   from information_schema.role_table_grants
   where grantee in ('anon', 'authenticated')
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
     and table_schema in ('platform','identity','geo','org','catalog','commerce','logistics','fleet','pricing','finance','engagement')),
  0,
  'browser roles cannot write to any table directly'
);

select is(
  (select count(*)::int from pg_policies
   where schemaname in ('platform','identity','geo','org','catalog','commerce','logistics','fleet','pricing','finance','engagement')
     and cmd <> 'SELECT'),
  0,
  'no client write policies exist'
);

select ok(
  not has_table_privilege('authenticated', 'identity.api_credentials', 'select'),
  'API key hashes are not selectable by clients'
);

select ok(
  (select count(*) from logistics.delivery_transitions) > 10
  and (select count(*) from commerce.order_transitions) > 5
  and (select count(*) from finance.payment_transitions) > 5,
  'state machine edges are seeded'
);

select is(
  (select count(*)::int from identity.permissions p
   where not exists (select 1 from identity.role_permissions rp where rp.permission_code = p.code)),
  0,
  'every permission is granted to at least one role'
);

select is(
  (select status from geo.cities where slug = 'ibadan'),
  'planned',
  'Ibadan is configured as the first market'
);

-- Security-definer helpers must pin search_path so they cannot be hijacked.
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'authz' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0,
  'all security definer functions pin search_path'
);

select * from finish();
rollback;
