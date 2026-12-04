-- Allow only unrestricted super-admins to suspend and reinstate platform accounts.
insert into identity.permissions (code) values ('platform.users.manage') on conflict (code) do nothing;
insert into identity.role_permissions (role_code, permission_code)
values ('super_admin', 'platform.users.manage') on conflict (role_code, permission_code) do nothing;
