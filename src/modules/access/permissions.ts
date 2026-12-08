/**
 * Permission catalog and default role grants.
 *
 * Permissions are stable strings. The same catalog is seeded into the database
 * (`identity.permissions`, `identity.role_permissions`) by migration, and a test
 * asserts the two never drift apart.
 */
export const PERMISSIONS = [
  // Organization and staff
  "org.view",
  "org.update",
  "members.view",
  "members.manage",
  "branches.view",
  "branches.manage",
  // Catalog and inventory
  "catalog.view",
  "catalog.manage",
  "inventory.view",
  "inventory.adjust",
  // Orders and fulfillment
  "orders.view",
  "orders.create",
  "orders.update_status",
  "orders.cancel",
  "fulfillment.update_status",
  // Deliveries
  "deliveries.view",
  "deliveries.create",
  "deliveries.cancel",
  "deliveries.assign",
  "deliveries.update_status",
  "deliveries.view_recipient_contact",
  // Money
  "payments.view",
  "refunds.create",
  "settlements.view",
  "settlements.approve",
  "settlements.adjust",
  "settlements.withdraw",
  "payout_accounts.manage",
  "pricing.view",
  "pricing.manage",
  "promotions.manage",
  // Customers and support
  "customers.view",
  "support.view",
  "support.respond",
  "reviews.moderate",
  // Integrations
  "integrations.manage",
  "api_keys.manage",
  "webhooks.manage",
  // Analytics
  "analytics.view",
  // Platform operations (only platform roles)
  "platform.vendors.verify",
  "platform.drivers.verify",
  "platform.drivers.view_documents",
  "platform.drivers.suspend",
  "platform.geo.manage",
  "platform.config.manage",
  "platform.roles.manage",
  "platform.audit.view",
  "platform.live_ops.view",
  "platform.users.manage",
  // Driver self-service
  "driver.jobs.view",
  "driver.jobs.accept",
  "driver.location.report",
  "driver.earnings.view",
  // Customer self-service
  "customer.orders.view",
  "customer.orders.create",
  "customer.addresses.manage",
  "customer.deliveries.track",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PLATFORM_ROLES = [
  "super_admin",
  "ops_manager",
  "ops_agent",
  "finance_admin",
  "support_agent",
  "compliance_reviewer",
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const ORGANIZATION_ROLES = ["owner", "manager", "branch_manager", "staff", "finance", "developer"] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

const ALL = PERMISSIONS;
const without = (...excluded: Permission[]) => ALL.filter((p) => !excluded.includes(p));

const OPS_BASE: Permission[] = [
  "org.view",
  "members.view",
  "branches.view",
  "catalog.view",
  "inventory.view",
  "orders.view",
  "orders.cancel",
  "deliveries.view",
  "deliveries.cancel",
  "deliveries.assign",
  "deliveries.update_status",
  "deliveries.view_recipient_contact",
  "payments.view",
  "customers.view",
  "support.view",
  "support.respond",
  "analytics.view",
  "platform.live_ops.view",
];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly Permission[]> = {
  // Everything except self-service permissions that only make sense for a driver or customer.
  super_admin: without(
    "driver.jobs.view",
    "driver.jobs.accept",
    "driver.location.report",
    "driver.earnings.view",
    "customer.orders.view",
    "customer.orders.create",
    "customer.addresses.manage",
    "customer.deliveries.track",
  ),
  ops_manager: [
    ...OPS_BASE,
    "refunds.create",
    "pricing.view",
    "pricing.manage",
    "promotions.manage",
    "reviews.moderate",
    "platform.vendors.verify",
    "platform.drivers.verify",
    "platform.drivers.suspend",
    "platform.geo.manage",
    "platform.audit.view",
  ],
  ops_agent: OPS_BASE,
  finance_admin: [
    "org.view",
    "orders.view",
    "deliveries.view",
    "payments.view",
    "refunds.create",
    "settlements.view",
    "settlements.approve",
    "settlements.adjust",
    "pricing.view",
    "analytics.view",
    "platform.audit.view",
  ],
  support_agent: ["org.view", "orders.view", "deliveries.view", "customers.view", "support.view", "support.respond", "payments.view"],
  compliance_reviewer: [
    "org.view",
    "platform.vendors.verify",
    "platform.drivers.verify",
    "platform.drivers.view_documents",
    "platform.audit.view",
  ],
};

export const ORGANIZATION_ROLE_PERMISSIONS: Record<OrganizationRole, readonly Permission[]> = {
  owner: [
    "org.view",
    "org.update",
    "members.view",
    "members.manage",
    "branches.view",
    "branches.manage",
    "catalog.view",
    "catalog.manage",
    "inventory.view",
    "inventory.adjust",
    "orders.view",
    "orders.create",
    "orders.update_status",
    "orders.cancel",
    "fulfillment.update_status",
    "deliveries.view",
    "deliveries.create",
    "deliveries.cancel",
    "deliveries.view_recipient_contact",
    "payments.view",
    "refunds.create",
    "settlements.view",
    "pricing.view",
    "promotions.manage",
    "customers.view",
    "support.view",
    "support.respond",
    "integrations.manage",
    "api_keys.manage",
    "webhooks.manage",
    "analytics.view",
  ],
  manager: [
    "org.view",
    "members.view",
    "branches.view",
    "catalog.view",
    "catalog.manage",
    "inventory.view",
    "inventory.adjust",
    "orders.view",
    "orders.create",
    "orders.update_status",
    "orders.cancel",
    "fulfillment.update_status",
    "deliveries.view",
    "deliveries.create",
    "deliveries.cancel",
    "deliveries.view_recipient_contact",
    "payments.view",
    "pricing.view",
    "promotions.manage",
    "customers.view",
    "support.view",
    "support.respond",
    "analytics.view",
  ],
  branch_manager: [
    "branches.view",
    "catalog.view",
    "inventory.view",
    "inventory.adjust",
    "orders.view",
    "orders.create",
    "orders.update_status",
    "orders.cancel",
    "fulfillment.update_status",
    "deliveries.view",
    "deliveries.create",
    "deliveries.cancel",
    "deliveries.view_recipient_contact",
    "payments.view",
    "payout_accounts.manage",
    "settlements.withdraw",
    "customers.view",
    "analytics.view",
  ],
  staff: [
    "branches.view",
    "catalog.view",
    "inventory.view",
    "orders.view",
    "orders.update_status",
    "fulfillment.update_status",
    "deliveries.view",
    "deliveries.create",
  ],
  finance: ["org.view", "orders.view", "payments.view", "settlements.view", "pricing.view", "analytics.view"],
  developer: ["org.view", "integrations.manage", "api_keys.manage", "webhooks.manage", "deliveries.view"],
};

export const DRIVER_PERMISSIONS: readonly Permission[] = [
  "driver.jobs.view",
  "driver.jobs.accept",
  "driver.location.report",
  "driver.earnings.view",
  "deliveries.update_status",
  "deliveries.view_recipient_contact",
];

export const CUSTOMER_PERMISSIONS: readonly Permission[] = [
  "customer.orders.view",
  "customer.orders.create",
  "customer.addresses.manage",
  "customer.deliveries.track",
];

/** Actions that require a recent MFA verification even for an authorized user. */
export const STEP_UP_PERMISSIONS: readonly Permission[] = [
  "members.manage",
  "refunds.create",
  "settlements.approve",
  "settlements.adjust",
  "pricing.manage",
  "api_keys.manage",
  "platform.roles.manage",
  "platform.config.manage",
  "platform.drivers.suspend",
  "platform.users.manage",
];
