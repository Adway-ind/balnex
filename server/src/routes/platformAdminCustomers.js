const express = require("express");
const pool = require("../config/db");

const { writeAdminAuditLog } = require("../utils/adminAuditLog");

const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");

const {
  sendAccountSuspensionEmail,
  sendAccountActivationEmail,
  testSuspensionEmail,
} = require("../services/emailService");

const router = express.Router();

router.use((req, res, next) => {
  console.log("[PLATFORM ADMIN CUSTOMERS ROUTER]", req.method, req.originalUrl);
  next();
});

const VALID_STATUSES = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "CANCELLED",
  "EXPIRED",
];

// --------------------------------------------------
// GET CUSTOMERS
// GET /api/platform-admin/customers
// --------------------------------------------------

router.get(
  "/",
  requirePlatformAdmin,
  requireAdminPermission("customers.read"),
  async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);

      const limit = Math.min(
        100,
        Math.max(1, parseInt(req.query.limit, 10) || 10),
      );

      const offset = (page - 1) * limit;

      const search =
        typeof req.query.search === "string"
          ? req.query.search.trim().slice(0, 100)
          : "";

      const status =
        typeof req.query.status === "string"
          ? req.query.status.trim().toUpperCase()
          : "";

      if (status && !VALID_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid subscription status.",
          validStatuses: VALID_STATUSES,
        });
      }

      const conditions = ["u.role = 'OWNER'"];
      const params = [];

      if (search) {
        conditions.push("(u.name LIKE ? OR u.email LIKE ? OR b.name LIKE ?)");

        const searchTerm = `%${search}%`;
        params.push(searchTerm, searchTerm, searchTerm);
      }

      if (status) {
        conditions.push("s.status = ?");
        params.push(status);
      }

      const whereSql = `WHERE ${conditions.join(" AND ")}`;

      const [countRows] = await pool.execute(
        `
        SELECT COUNT(*) AS total
        FROM users u
        INNER JOIN businesses b
          ON b.id = u.business_id
        LEFT JOIN business_subscriptions s
          ON s.id = (
            SELECT bs2.id
            FROM business_subscriptions bs2
            WHERE bs2.business_id = b.id
            ORDER BY bs2.created_at DESC, bs2.id DESC
            LIMIT 1
          )
        ${whereSql}
        `,
        params,
      );

      const [customers] = await pool.execute(
        `
        SELECT
          u.id AS owner_id,
          u.name AS owner_name,
          u.email AS owner_email,
          u.created_at AS registered_at,

          b.id AS business_id,
          b.name AS business_name,
          b.account_status,

          s.id AS subscription_id,
          s.status AS subscription_status,
          s.billing_cycle,
          s.trial_starts_at,
          s.trial_ends_at,
          s.current_period_starts_at,
          s.current_period_ends_at,
          s.cancel_at_period_end,
          s.cancelled_at,
          s.created_at AS subscription_created_at,

          p.id AS plan_id,
          p.plan_key,
          p.name AS plan_name,
          p.monthly_price,
          p.annual_price,
          p.currency

        FROM users u

        INNER JOIN businesses b
          ON b.id = u.business_id

        LEFT JOIN business_subscriptions s
          ON s.id = (
            SELECT bs2.id
            FROM business_subscriptions bs2
            WHERE bs2.business_id = b.id
            ORDER BY bs2.created_at DESC, bs2.id DESC
            LIMIT 1
          )

        LEFT JOIN subscription_plans p
          ON p.id = s.plan_id

        ${whereSql}

        ORDER BY u.created_at DESC, u.id DESC
        LIMIT ${limit} OFFSET ${offset}
        `,
        params,
      );

      const total = Number(countRows[0].total);

      return res.json({
        success: true,
        customers,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      console.error("Platform admin customer list error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load customers.",
      });
    }
  },
);

// --------------------------------------------------
// SUSPEND BUSINESS ACCOUNT
// PATCH /api/platform-admin/customers/:businessId/suspend
// --------------------------------------------------

router.patch(
  "/:businessId/suspend",
  requirePlatformAdmin,
  requireAdminPermission("customers.manage"),
  async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);

      if (!Number.isSafeInteger(businessId) || businessId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      // Get business and registered owner email.
      const [businessRows] = await pool.execute(
        `
        SELECT
          b.id,
          b.name,
          b.account_status,
          (
            SELECT u.email
            FROM users u
            WHERE u.business_id = COALESCE(b.billing_business_id, b.id)
              AND u.role = 'OWNER'
            ORDER BY u.id ASC
            LIMIT 1
          ) AS owner_email
        FROM businesses b
        WHERE b.id = ?
        LIMIT 1
        `,
        [businessId],
      );

      if (!businessRows.length) {
        return res.status(404).json({
          success: false,
          message: "Business not found.",
        });
      }

      const business = businessRows[0];

      // Avoid duplicate emails for already suspended accounts.
      if (business.account_status === "SUSPENDED") {
        return res.json({
          success: true,
          message: "Business account is already suspended.",
          account_status: "SUSPENDED",
          email_sent: false,
          email_message: "No new notification was sent.",
        });
      }

      if (business.account_status !== "ACTIVE") {
        return res.status(409).json({
          success: false,
          message: "Only active business accounts can be suspended.",
          account_status: business.account_status,
        });
      }

      // Update account status first.
      const [updateResult] = await pool.execute(
        `
        UPDATE businesses
        SET account_status = 'SUSPENDED'
        WHERE id = ?
          AND account_status = 'ACTIVE'
        `,
        [businessId],
      );

      if (updateResult.affectedRows === 0) {
        return res.status(409).json({
          success: false,
          message: "Business account status could not be updated.",
        });
      }

      // Record audit log.
      await writeAdminAuditLog({
        adminId: req.platformAdmin.id,
        actionKey: "business.account.suspended",
        targetType: "business",
        targetId: businessId,
        req,
      });

      // Send suspension email.
      let emailSent = false;
      let emailMessage = "";

      if (business.owner_email) {
        try {
          const emailResult = await sendAccountSuspensionEmail({
            to: business.owner_email,
            businessName: business.name,
          });

          emailSent =
            Array.isArray(emailResult.accepted) &&
            emailResult.accepted.length > 0;

          emailMessage = emailSent
            ? "Suspension notification email sent successfully."
            : "SMTP did not accept the recipient.";

          console.log("[SUSPENSION EMAIL RESULT]", {
            businessId,
            ownerEmail: business.owner_email,
            messageId: emailResult.messageId,
            accepted: emailResult.accepted,
            rejected: emailResult.rejected,
          });
        } catch (emailError) {
          emailMessage =
            "Account suspended, but the notification email could not be sent.";

          console.error("[SUSPENSION EMAIL ERROR]", {
            businessId,
            ownerEmail: business.owner_email,
            errorName: emailError.name,
            code: emailError.code,
            message: emailError.message,
            command: emailError.command,
            response: emailError.response,
            responseCode: emailError.responseCode,
            syscall: emailError.syscall,
            address: emailError.address,
            port: emailError.port,
            stack: emailError.stack,
          });
        }
      } else {
        emailMessage =
          "Account suspended, but no registered owner email was found.";

        console.error(
          `[SUSPENSION EMAIL] No owner email found for business ${businessId}`,
        );
      }

      return res.json({
        success: true,
        message: emailSent
          ? "Business account suspended and notification email sent."
          : "Business account suspended successfully. Email notification failed.",
        account_status: "SUSPENDED",
        email_sent: emailSent,
        email_message: emailMessage,
      });
    } catch (error) {
      console.error("Business suspension error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to suspend business account.",
      });
    }
  },
);

// --------------------------------------------------
// ACTIVATE BUSINESS ACCOUNT
// PATCH /api/platform-admin/customers/:businessId/activate
// --------------------------------------------------

router.patch(
  "/:businessId/activate",
  requirePlatformAdmin,
  requireAdminPermission("customers.manage"),
  async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);

      if (!Number.isSafeInteger(businessId) || businessId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      // Get business and registered owner email.
      const [businessRows] = await pool.execute(
        `
        SELECT
          b.id,
          b.name,
          b.account_status,
          (
            SELECT u.email
            FROM users u
            WHERE u.business_id = COALESCE(b.billing_business_id, b.id)
              AND u.role = 'OWNER'
            ORDER BY u.id ASC
            LIMIT 1
          ) AS owner_email
        FROM businesses b
        WHERE b.id = ?
        LIMIT 1
        `,
        [businessId],
      );

      if (!businessRows.length) {
        return res.status(404).json({
          success: false,
          message: "Business not found.",
        });
      }

      const business = businessRows[0];

      // Avoid duplicate emails for already active accounts.
      if (business.account_status === "ACTIVE") {
        return res.json({
          success: true,
          message: "Business account is already active.",
          account_status: "ACTIVE",
          email_sent: false,
          email_message: "No new notification was sent.",
        });
      }

      if (business.account_status !== "SUSPENDED") {
        return res.status(409).json({
          success: false,
          message: "Only suspended business accounts can be activated.",
          account_status: business.account_status,
        });
      }

      // Update account status.
      const [updateResult] = await pool.execute(
        `
        UPDATE businesses
        SET account_status = 'ACTIVE'
        WHERE id = ?
          AND account_status = 'SUSPENDED'
        `,
        [businessId],
      );

      if (updateResult.affectedRows === 0) {
        return res.status(409).json({
          success: false,
          message: "Business account status could not be updated.",
        });
      }

      // Record audit log.
      await writeAdminAuditLog({
        adminId: req.platformAdmin.id,
        actionKey: "business.account.activated",
        targetType: "business",
        targetId: businessId,
        req,
      });

      // Send activation email.
      let emailSent = false;
      let emailMessage = "";

      if (business.owner_email) {
        try {
          const emailResult = await sendAccountActivationEmail({
            to: business.owner_email,
            businessName: business.name,
          });

          emailSent =
            Array.isArray(emailResult.accepted) &&
            emailResult.accepted.length > 0;

          emailMessage = emailSent
            ? "Activation notification email sent successfully."
            : "SMTP did not accept the recipient.";

          console.log("[ACTIVATION EMAIL RESULT]", {
            businessId,
            ownerEmail: business.owner_email,
            messageId: emailResult.messageId,
            accepted: emailResult.accepted,
            rejected: emailResult.rejected,
          });
        } catch (emailError) {
          emailMessage =
            "Account activated, but the notification email could not be sent.";

          console.error("[ACTIVATION EMAIL ERROR]", {
            businessId,
            ownerEmail: business.owner_email,
            errorName: emailError.name,
            code: emailError.code,
            message: emailError.message,
            command: emailError.command,
            response: emailError.response,
            responseCode: emailError.responseCode,
            syscall: emailError.syscall,
            address: emailError.address,
            port: emailError.port,
            stack: emailError.stack,
          });
        }
      } else {
        emailMessage =
          "Account activated, but no registered owner email was found.";

        console.error(
          `[ACTIVATION EMAIL] No owner email found for business ${businessId}`,
        );
      }

      return res.json({
        success: true,
        message: emailSent
          ? "Business account activated and notification email sent."
          : "Business account activated successfully. Email notification failed.",
        account_status: "ACTIVE",
        email_sent: emailSent,
        email_message: emailMessage,
      });
    } catch (error) {
      console.error("Business activation error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to activate business account.",
      });
    }
  },
);

// --------------------------------------------------
// GET CUSTOMER DETAILS
// GET /api/platform-admin/customers/:businessId
// --------------------------------------------------

router.get(
  "/:businessId",
  requirePlatformAdmin,
  requireAdminPermission("customers.read"),
  async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);

      if (!Number.isSafeInteger(businessId) || businessId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      // Business, primary owner and latest subscription only.
      const [businessRows] = await pool.execute(
        `
        SELECT
          b.id AS business_id,
          b.name AS business_name,
          b.account_status,
          b.created_at AS business_registered_at,
          -- Set for an extra business: the business on the same login that pays.
          b.billing_business_id,
          main.name AS main_business_name,

          u.id AS owner_id,
          u.name AS owner_name,
          u.email AS owner_email,
          u.created_at AS owner_registered_at,

          s.id AS subscription_id,
          s.status AS subscription_status,
          s.billing_cycle,
          s.trial_starts_at,
          s.trial_ends_at,
          s.current_period_starts_at,
          s.current_period_ends_at,
          s.cancel_at_period_end,
          s.cancelled_at,

          p.id AS plan_id,
          p.plan_key,
          p.name AS plan_name,
          p.monthly_price,
          p.annual_price,
          p.currency

        FROM businesses b

        LEFT JOIN businesses main
          ON main.id = b.billing_business_id

        LEFT JOIN users u
          ON u.id = (
            SELECT u2.id
            FROM users u2
            WHERE u2.business_id = COALESCE(b.billing_business_id, b.id)
              AND u2.role = 'OWNER'
            ORDER BY u2.id ASC
            LIMIT 1
          )

        LEFT JOIN business_subscriptions s
          ON s.id = (
            SELECT bs.id
            FROM business_subscriptions bs
            WHERE bs.business_id = COALESCE(b.billing_business_id, b.id)
            ORDER BY bs.created_at DESC, bs.id DESC
            LIMIT 1
          )

        LEFT JOIN subscription_plans p
          ON p.id = s.plan_id

        WHERE b.id = ?
        LIMIT 1
        `,
        [businessId],
      );

      if (!businessRows.length) {
        return res.status(404).json({
          success: false,
          message: "Business not found.",
        });
      }

      // The other businesses covered by this one's plan.
      const [extraBusinesses] = await pool.execute(
        `SELECT id, name, account_status
         FROM businesses
         WHERE billing_business_id = ?
         ORDER BY id`,
        [businessId],
      );

      return res.json({
        success: true,
        business: { ...businessRows[0], extra_businesses: extraBusinesses },
      });
    } catch (error) {
      console.error("Platform admin customer details error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load customer details.",
      });
    }
  },
);

// --------------------------------------------------
// UPDATE CUSTOMER BUSINESS PROFILE
// PATCH /api/platform-admin/customers/:businessId/profile
// --------------------------------------------------

router.patch(
  "/:businessId/profile",
  requirePlatformAdmin,
  requireAdminPermission("customers.manage"),
  async (req, res) => {
    let connection;

    try {
      const businessId = Number(req.params.businessId);

      if (!Number.isSafeInteger(businessId) || businessId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      const businessName =
        typeof req.body.business_name === "string"
          ? req.body.business_name.trim()
          : "";

      const ownerName =
        typeof req.body.owner_name === "string"
          ? req.body.owner_name.trim()
          : "";

      const ownerEmail =
        typeof req.body.owner_email === "string"
          ? req.body.owner_email.trim().toLowerCase()
          : "";

      if (!businessName || !ownerName || !ownerEmail) {
        return res.status(400).json({
          success: false,
          message: "Business name, owner name and owner email are required.",
        });
      }

      if (
        businessName.length > 150 ||
        ownerName.length > 150 ||
        ownerEmail.length > 255
      ) {
        return res.status(400).json({
          success: false,
          message: "One or more fields exceed the allowed length.",
        });
      }

      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      if (!emailPattern.test(ownerEmail)) {
        return res.status(400).json({
          success: false,
          message: "Enter a valid owner email address.",
        });
      }

      connection = await pool.getConnection();
      await connection.beginTransaction();

      // Lock the business record.
      const [businessRows] = await connection.execute(
        `
        SELECT id, name
        FROM businesses
        WHERE id = ?
        LIMIT 1
        FOR UPDATE
        `,
        [businessId],
      );

      if (!businessRows.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Business not found.",
        });
      }

      // Lock the primary owner separately.
      const [ownerRows] = await connection.execute(
        `
        SELECT id, name, email
        FROM users
        WHERE business_id = ?
          AND role = 'OWNER'
        ORDER BY id ASC
        LIMIT 1
        FOR UPDATE
        `,
        [businessId],
      );

      if (!ownerRows.length) {
        await connection.rollback();

        return res.status(409).json({
          success: false,
          message: "No registered owner was found for this business.",
        });
      }

      const existingBusiness = businessRows[0];
      const existingOwner = ownerRows[0];

      // Prevent duplicate owner emails.
      const [duplicateRows] = await connection.execute(
        `
        SELECT id
        FROM users
        WHERE email = ?
          AND id <> ?
        LIMIT 1
        `,
        [ownerEmail, existingOwner.id],
      );

      if (duplicateRows.length) {
        await connection.rollback();

        return res.status(409).json({
          success: false,
          message: "This email address is already registered to another user.",
        });
      }

      // Record only fields that actually changed.
      const changes = [];

      if (existingBusiness.name !== businessName) {
        changes.push({
          field: "business_name",
          old_value: existingBusiness.name,
          new_value: businessName,
        });
      }

      if (existingOwner.name !== ownerName) {
        changes.push({
          field: "owner_name",
          old_value: existingOwner.name,
          new_value: ownerName,
        });
      }

      if (existingOwner.email.toLowerCase() !== ownerEmail) {
        changes.push({
          field: "owner_email",
          old_value: existingOwner.email,
          new_value: ownerEmail,
        });
      }

      // Nothing changed: don't create an unnecessary audit entry.
      if (changes.length === 0) {
        await connection.rollback();

        return res.json({
          success: true,
          message: "No profile changes detected.",
          changes: [],
          business: {
            business_id: businessId,
            business_name: existingBusiness.name,
            owner_id: existingOwner.id,
            owner_name: existingOwner.name,
            owner_email: existingOwner.email,
          },
        });
      }

      // Update business name only when changed.
      if (existingBusiness.name !== businessName) {
        await connection.execute(
          `
          UPDATE businesses
          SET name = ?
          WHERE id = ?
          `,
          [businessName, businessId],
        );
      }

      // Update owner information only when changed.
      if (
        existingOwner.name !== ownerName ||
        existingOwner.email.toLowerCase() !== ownerEmail
      ) {
        const emailChanged = existingOwner.email.toLowerCase() !== ownerEmail;

        await connection.execute(
          `
    UPDATE users
    SET name = ?,
        email = ?,
        token_version = token_version + ?
    WHERE id = ?
      AND business_id = ?
      AND role = 'OWNER'
    `,
          [
            ownerName,
            ownerEmail,
            emailChanged ? 1 : 0,
            existingOwner.id,
            businessId,
          ],
        );
      }

      await connection.commit();

      // Record the exact fields changed.
      try {
        await writeAdminAuditLog({
          adminId: req.platformAdmin.id,
          actionKey: "business.profile.updated",
          targetType: "business",
          targetId: businessId,
          req,
          metadata: {
            changes,
          },
        });
      } catch (auditError) {
        console.error("Customer profile audit log error:", auditError);
      }

      return res.json({
        success: true,
        message: "Business profile updated successfully.",
        changes,
        business: {
          business_id: businessId,
          business_name: businessName,
          owner_id: existingOwner.id,
          owner_name: ownerName,
          owner_email: ownerEmail,
        },
      });
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error("Profile update rollback error:", rollbackError);
        }
      }

      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          success: false,
          message: "This email address is already registered.",
        });
      }

      console.error("Customer profile update error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to update customer profile.",
      });
    } finally {
      if (connection) {
        connection.release();
      }
    }
  },
);

router.get(
  "/:businessId/activity",
  requirePlatformAdmin,
  requireAdminPermission("customers.read"),
  async (req, res) => {
    try {
      const businessId = Number(req.params.businessId);

      if (!Number.isSafeInteger(businessId) || businessId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      // Confirm the business exists.
      const [businessRows] = await pool.execute(
        `SELECT id, name FROM businesses WHERE id = ? LIMIT 1`,
        [businessId],
      );

      if (!businessRows.length) {
        return res.status(404).json({
          success: false,
          message: "Business not found.",
        });
      }

      // Retrieve the latest 50 administrative actions.
      const [activityRows] = await pool.execute(
        `
        
SELECT
  al.id,
  al.platform_admin_id,
  pa.name AS admin_name,
  al.action_key,
  al.target_type,
  al.target_id,
  al.metadata_text,
  al.created_at

FROM admin_audit_logs al

LEFT JOIN platform_admins pa
  ON pa.id = al.platform_admin_id

WHERE al.target_type = 'business'
  AND al.target_id = ?

ORDER BY al.created_at DESC, al.id DESC

LIMIT 50

        `,
        [String(businessId)],
      );

      return res.json({
        success: true,
        business: {
          business_id: businessRows[0].id,
          business_name: businessRows[0].name,
        },
        activity: activityRows,
      });
    } catch (error) {
      console.error("Platform admin customer activity error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load customer activity.",
      });
    }
  },
);

module.exports = router;
