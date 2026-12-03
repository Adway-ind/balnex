-- Give the Billing, Support and Operations admin roles their permissions.
--
-- Until now only Super Admin had permissions, so admins with the other roles
-- could sign in but couldn't open any page. Super Admin isn't changed.
--
-- Only Super Admin can manage administrators, plans and prices, settings,
-- announcements, emergency controls, the security center or AI credits.
--
-- Rows are matched by role and permission name. Running it again adds nothing.
-- To undo it for one role, delete that role's rows from admin_role_permissions.
-- People with a changed role keep working; the API reads permissions on every
-- request.

START TRANSACTION;

INSERT IGNORE INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM admin_roles r
  JOIN admin_permissions p
    ON (r.role_key, p.permission_key) IN (
      -- Billing Admin: subscriptions, billing and refunds.
      ('BILLING_ADMIN', 'dashboard.read'),
      ('BILLING_ADMIN', 'businesses.read'),
      ('BILLING_ADMIN', 'customers.read'),
      ('BILLING_ADMIN', 'plans.read'),
      ('BILLING_ADMIN', 'subscriptions.read'),
      ('BILLING_ADMIN', 'subscriptions.manage'),
      ('BILLING_ADMIN', 'billing.read'),
      ('BILLING_ADMIN', 'billing.refund'),
      ('BILLING_ADMIN', 'credits.read'),
      ('BILLING_ADMIN', 'reminders.read'),

      -- Support Admin: read-only, to answer shop owners.
      ('SUPPORT_ADMIN', 'dashboard.read'),
      ('SUPPORT_ADMIN', 'businesses.read'),
      ('SUPPORT_ADMIN', 'customers.read'),
      ('SUPPORT_ADMIN', 'plans.read'),
      ('SUPPORT_ADMIN', 'subscriptions.read'),
      ('SUPPORT_ADMIN', 'ai_calls.read'),
      ('SUPPORT_ADMIN', 'credits.read'),
      ('SUPPORT_ADMIN', 'reminders.read'),

      -- Operations Admin: shop accounts, usage, reminders and audit logs.
      ('OPERATIONS_ADMIN', 'dashboard.read'),
      ('OPERATIONS_ADMIN', 'businesses.read'),
      ('OPERATIONS_ADMIN', 'customers.read'),
      ('OPERATIONS_ADMIN', 'customers.manage'),
      ('OPERATIONS_ADMIN', 'plans.read'),
      ('OPERATIONS_ADMIN', 'subscriptions.read'),
      ('OPERATIONS_ADMIN', 'ai_calls.read'),
      ('OPERATIONS_ADMIN', 'credits.read'),
      ('OPERATIONS_ADMIN', 'reminders.read'),
      ('OPERATIONS_ADMIN', 'reminders.manage'),
      ('OPERATIONS_ADMIN', 'audit.read'),
      ('OPERATIONS_ADMIN', 'audit_logs.read')
    );

COMMIT;
