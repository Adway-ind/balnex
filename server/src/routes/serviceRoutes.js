const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const {
  requireActiveSubscription,
} = require("../middleware/subscriptionMiddleware");
const { replyToLimit, withLockedPlan } = require("../services/planLimits");

router.use(requireAuth);

// =====================================================
// BUSINESS SERVICE CATEGORY MANAGEMENT
// =====================================================

// GET /api/services/categories
// List categories belonging to the authenticated business.
router.get("/categories", async (req, res) => {
  try {
    const businessId = req.user.businessId;

    const [categories] = await pool.execute(
      `SELECT
         c.id,
         c.category_name,
         c.status,
         c.created_at,
         c.updated_at,
         COUNT(s.id) AS service_count
       FROM service_categories c
       LEFT JOIN services s
         ON s.business_category_id = c.id
         AND s.business_id = c.business_id
         AND s.deleted_at IS NULL
       WHERE c.business_id = ?
       GROUP BY
         c.id,
         c.category_name,
         c.status,
         c.created_at,
         c.updated_at
       ORDER BY c.category_name ASC`,
      [businessId],
    );

    return res.json({
      success: true,
      data: categories,
    });
  } catch (error) {
    console.error("List service categories error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch service categories",
    });
  }
});

// POST /api/services/categories
// Create a category for the authenticated business.
router.post("/categories", requireActiveSubscription, async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const categoryName =
      typeof req.body?.category_name === "string"
        ? req.body.category_name.trim()
        : "";

    if (!categoryName || categoryName.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Category name is required and must be at most 100 characters",
      });
    }

    const [result] = await pool.execute(
      `INSERT INTO service_categories
           (business_id, category_name)
         VALUES (?, ?)`,
      [businessId, categoryName],
    );

    const [created] = await pool.execute(
      `SELECT id, category_name, status, created_at, updated_at
         FROM service_categories
         WHERE id = ? AND business_id = ?`,
      [result.insertId, businessId],
    );

    return res.status(201).json({
      success: true,
      message: "Category created successfully",
      data: created[0],
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This category already exists in your business",
      });
    }

    console.error("Create service category error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to create category",
    });
  }
});

// PATCH /api/services/categories/:id
// Rename or activate/deactivate a category.
router.patch("/categories/:id", requireActiveSubscription, async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const categoryId = Number(req.params.id);

    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
    }

    const hasName = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "category_name",
    );

    const hasStatus = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "status",
    );

    if (!hasName && !hasStatus) {
      return res.status(400).json({
        success: false,
        message: "Provide category_name or status",
      });
    }

    const updates = [];
    const values = [];

    if (hasName) {
      const categoryName =
        typeof req.body.category_name === "string"
          ? req.body.category_name.trim()
          : "";

      if (!categoryName || categoryName.length > 100) {
        return res.status(400).json({
          success: false,
          message:
            "Category name is required and must be at most 100 characters",
        });
      }

      updates.push("category_name = ?");
      values.push(categoryName);
    }

    if (hasStatus) {
      if (!["ACTIVE", "INACTIVE"].includes(req.body.status)) {
        return res.status(400).json({
          success: false,
          message: "Status must be ACTIVE or INACTIVE",
        });
      }

      updates.push("status = ?");
      values.push(req.body.status);
    }

    values.push(categoryId, businessId);

    const [result] = await pool.execute(
      `UPDATE service_categories
         SET ${updates.join(", ")}
         WHERE id = ? AND business_id = ?`,
      values,
    );

    if (result.affectedRows === 0) {
      const [existing] = await pool.execute(
        `SELECT id
           FROM service_categories
           WHERE id = ? AND business_id = ?`,
        [categoryId, businessId],
      );

      if (!existing.length) {
        return res.status(404).json({
          success: false,
          message: "Category not found",
        });
      }
    }

    const [updated] = await pool.execute(
      `SELECT id, category_name, status, created_at, updated_at
         FROM service_categories
         WHERE id = ? AND business_id = ?`,
      [categoryId, businessId],
    );

    return res.json({
      success: true,
      message: "Category updated successfully",
      data: updated[0],
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This category name already exists in your business",
      });
    }

    console.error("Update service category error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to update category",
    });
  }
});

const VALID_SUPPLY_TYPES = ["SERVICE", "GOODS", "MIXED"];
const VALID_SERVICE_CATEGORIES = ["GENERAL"];

function validateClassification(supplyType, serviceCategory) {
  if (!VALID_SUPPLY_TYPES.includes(supplyType)) {
    return "Supply type must be SERVICE, GOODS or MIXED";
  }

  if (!VALID_SERVICE_CATEGORIES.includes(serviceCategory)) {
    return "For the current release, service category must be GENERAL";
  }

  return null;
}

const validDecimal = (value) =>
  (typeof value === "number" || typeof value === "string") &&
  /^\d+(\.\d{1,2})?$/.test(String(value));

const serviceSelect = `
  SELECT
    s.id,
    s.name,
    s.description,
    s.hsn_sac_code,
    s.supply_type,
    s.service_category,
    s.business_category_id,
    (
      SELECT sc.category_name
      FROM service_categories sc
      WHERE sc.id = s.business_category_id
        AND sc.business_id = s.business_id
    ) AS business_category_name,
    (
      SELECT sc.status
      FROM service_categories sc
      WHERE sc.id = s.business_category_id
        AND sc.business_id = s.business_id
    ) AS business_category_status,
    s.default_price,
    s.default_tax_rate,
    s.is_active,
    s.created_at,
    s.updated_at
  FROM services s
`;

// List services: remains accessible after subscription expiry.
router.get("/", async (req, res) => {
  try {
    const [services] = await pool.execute(
      `${serviceSelect}
       WHERE business_id = ?
         AND deleted_at IS NULL
       ORDER BY name ASC`,
      [req.user.businessId],
    );

    return res.json({ success: true, data: services });
  } catch (error) {
    console.error("List services error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch services",
    });
  }
});

// Create service: requires a valid subscription.
router.post("/", requireActiveSubscription, async (req, res) => {
  try {
    const {
      name,
      description = null,
      hsn_sac_code = null,
      default_price,
      default_tax_rate = 0,
      supply_type,
      service_category,
      business_category_id,
    } = req.body || {};

    const serviceName = typeof name === "string" ? name.trim() : "";
    const price = Number(default_price);
    const taxRate = Number(default_tax_rate);
    const hsnSacCode =
      hsn_sac_code === null || hsn_sac_code === ""
        ? null
        : String(hsn_sac_code).trim();

    if (hsnSacCode !== null && !/^(?:\d{4}|\d{6}|\d{8})$/.test(hsnSacCode)) {
      return res.status(400).json({
        success: false,
        message: "HSN/SAC code must contain 4, 6 or 8 digits",
      });
    }

    if (!serviceName || serviceName.length > 150) {
      return res.status(400).json({
        success: false,
        message: "Service name is required and must be at most 150 characters",
      });
    }

    // The price is optional. Without one, it's typed on each invoice line.
    const hasPrice =
      default_price !== undefined &&
      default_price !== null &&
      default_price !== "";

    if (
      hasPrice &&
      (!validDecimal(default_price) ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > 9999999999.99)
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid service price with up to two decimal places",
      });
    }

    if (
      default_tax_rate === "" ||
      !validDecimal(default_tax_rate) ||
      !Number.isFinite(taxRate) ||
      taxRate < 0 ||
      taxRate > 100
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Tax rate must be between 0 and 100, with up to two decimal places",
      });
    }

    if (
      description !== null &&
      (typeof description !== "string" || description.length > 65535)
    ) {
      return res.status(400).json({
        success: false,
        message: "Description must be text",
      });
    }

    const classificationError = validateClassification(
      supply_type,
      service_category,
    );

    if (classificationError) {
      return res.status(400).json({
        success: false,
        message: classificationError,
      });
    }

    let businessCategoryId = null;

    if (business_category_id !== undefined && business_category_id !== null) {
      businessCategoryId = Number(business_category_id);

      if (
        !Number.isSafeInteger(businessCategoryId) ||
        businessCategoryId <= 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid business category ID",
        });
      }
    }

    // Backward compatibility: old frontend requests without a category ID
    // will automatically use this business's General category.
    if (businessCategoryId === null) {
      const [generalCategory] = await pool.execute(
        `SELECT id
     FROM service_categories
     WHERE business_id = ?
       AND category_name = 'General'
       AND status = 'ACTIVE'
     LIMIT 1`,
        [req.user.businessId],
      );

      if (!generalCategory.length) {
        return res.status(400).json({
          success: false,
          message: "Please select a valid service category",
        });
      }

      businessCategoryId = generalCategory[0].id;
    } else {
      const [category] = await pool.execute(
        `SELECT id
     FROM service_categories
     WHERE id = ?
       AND business_id = ?
       AND status = 'ACTIVE'`,
        [businessCategoryId, req.user.businessId],
      );

      if (!category.length) {
        return res.status(400).json({
          success: false,
          message: "Selected category is invalid or inactive",
        });
      }
    }

    const [result] = await withLockedPlan(
      req.user.businessId,
      async (connection, checkRoom) => {
        await checkRoom("items");

        return connection.execute(
      `INSERT INTO services
  (
    business_id,
    name,
    description,
    hsn_sac_code,
    supply_type,
    service_category,
    business_category_id,
    default_price,
    default_tax_rate
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.businessId,
        serviceName,
        description?.trim() || null,
        hsnSacCode,
        supply_type,
        service_category,
        businessCategoryId,
        hasPrice ? price.toFixed(2) : null,
        taxRate.toFixed(2),
      ],
    );
      },
    );

    const [created] = await pool.execute(
      `${serviceSelect}
       WHERE id = ? AND business_id = ?`,
      [result.insertId, req.user.businessId],
    );

    return res.status(201).json({
      success: true,
      message: "Service created successfully",
      data: created[0],
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "A service with this name already exists in your business",
      });
    }

    if (replyToLimit(error, res)) return;

    console.error("Create service error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to create service",
    });
  }
});

// Update service: requires a valid subscription.

router.patch("/:id", requireActiveSubscription, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid service ID",
      });
    }

    const allowedFields = [
      "name",
      "description",
      "hsn_sac_code",
      "supply_type",
      "service_category",
      "business_category_id",
      "default_price",
      "default_tax_rate",
      "is_active",
    ];

    const suppliedFields = allowedFields.filter((field) =>
      Object.prototype.hasOwnProperty.call(req.body || {}, field),
    );

    if (suppliedFields.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one field to update",
      });
    }

    // Verify service ownership
    const [existing] = await pool.execute(
      `SELECT id
       FROM services
       WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
      [id, req.user.businessId],
    );

    if (!existing.length) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    const updates = [];
    const values = [];

    for (const field of suppliedFields) {
      const value = req.body[field];

      // SERVICE NAME
      if (field === "name") {
        if (
          typeof value !== "string" ||
          !value.trim() ||
          value.trim().length > 150
        ) {
          return res.status(400).json({
            success: false,
            message:
              "Service name is required and must be at most 150 characters",
          });
        }

        updates.push("name = ?");
        values.push(value.trim());

        // HSN / SAC CODE
      } else if (field === "hsn_sac_code") {
        const code =
          value === null || value === ""
            ? null
            : typeof value === "string"
              ? value.trim()
              : "";

        if (
          code !== null &&
          code !== "" &&
          !/^(?:\d{4}|\d{6}|\d{8})$/.test(code)
        ) {
          return res.status(400).json({
            success: false,
            message: "HSN/SAC code must contain 4, 6 or 8 digits",
          });
        }

        updates.push("hsn_sac_code = ?");
        values.push(code || null);

        // DESCRIPTION
      } else if (field === "description") {
        if (value !== null && typeof value !== "string") {
          return res.status(400).json({
            success: false,
            message: "Description must be text or null",
          });
        }

        updates.push("description = ?");
        values.push(value?.trim() || null);

        // DEFAULT PRICE
      } else if (field === "default_price") {
        // An empty price clears it: it's then typed on each invoice line.
        const noPrice = value === "" || value === null;

        if (
          !noPrice &&
          (!validDecimal(value) ||
            !Number.isFinite(Number(value)) ||
            Number(value) < 0 ||
            Number(value) > 9999999999.99)
        ) {
          return res.status(400).json({
            success: false,
            message:
              "Enter a valid non-negative price with up to two decimal places",
          });
        }

        updates.push("default_price = ?");
        values.push(noPrice ? null : Number(value).toFixed(2));

        // DEFAULT TAX RATE
      } else if (field === "default_tax_rate") {
        if (
          value === "" ||
          value === null ||
          value === undefined ||
          !validDecimal(value) ||
          !Number.isFinite(Number(value)) ||
          Number(value) < 0 ||
          Number(value) > 100
        ) {
          return res.status(400).json({
            success: false,
            message: "Tax rate must be between 0 and 100",
          });
        }

        updates.push("default_tax_rate = ?");
        values.push(Number(value).toFixed(2));

        // ACTIVE / INACTIVE SERVICE
      } else if (field === "is_active") {
        if (![0, 1, true, false].includes(value)) {
          return res.status(400).json({
            success: false,
            message: "is_active must be true, false, 1 or 0",
          });
        }

        updates.push("is_active = ?");
        values.push(value === true || value === 1 ? 1 : 0);

        // SUPPLY TYPE
      } else if (field === "supply_type") {
        if (!VALID_SUPPLY_TYPES.includes(value)) {
          return res.status(400).json({
            success: false,
            message: "Supply type must be SERVICE, GOODS or MIXED",
          });
        }

        updates.push("supply_type = ?");
        values.push(value);

        // GST SERVICE CATEGORY
      } else if (field === "service_category") {
        if (!VALID_SERVICE_CATEGORIES.includes(value)) {
          return res.status(400).json({
            success: false,
            message:
              "For the current release, service category must be GENERAL",
          });
        }

        updates.push("service_category = ?");
        values.push(value);

        // BUSINESS CATALOGUE CATEGORY
      } else if (field === "business_category_id") {
        const categoryId = Number(value);

        if (
          value === null ||
          value === "" ||
          !Number.isSafeInteger(categoryId) ||
          categoryId <= 0
        ) {
          return res.status(400).json({
            success: false,
            message: "Invalid business category ID",
          });
        }

        // Verify category belongs to this business and is active
        const [category] = await pool.execute(
          `SELECT id
           FROM service_categories
           WHERE id = ?
             AND business_id = ?
             AND status = 'ACTIVE'`,
          [categoryId, req.user.businessId],
        );

        if (!category.length) {
          return res.status(400).json({
            success: false,
            message: "Selected category is invalid or inactive",
          });
        }

        updates.push("business_category_id = ?");
        values.push(categoryId);
      }
    }

    // Update only the authenticated business's service
    values.push(id, req.user.businessId);

    await withLockedPlan(
      req.user.businessId,
      async (connection, checkRoom) => {
        if ([1, true].includes(req.body.is_active)) {
          const [services] = await connection.execute(
            `SELECT is_active
             FROM services
             WHERE id = ? AND business_id = ?
             FOR UPDATE`,
            [id, req.user.businessId],
          );

          // Turning it back on needs a free space.
          if (Number(services[0]?.is_active) === 0) await checkRoom("items");
        }

        await connection.execute(
          `UPDATE services
           SET ${updates.join(", ")}
           WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
          values,
        );
      },
    );

    // Return updated service
    const [updated] = await pool.execute(
      `${serviceSelect}
       WHERE s.id = ? AND s.business_id = ?`,
      [id, req.user.businessId],
    );

    return res.json({
      success: true,
      message: "Service updated successfully",
      data: updated[0],
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "A service with this name already exists in your business",
      });
    }

    if (replyToLimit(error, res)) return;

    console.error("Update service error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to update service",
    });
  }
});

// Delete service: a soft delete, so old invoices and quotations that point at
// it stay as they are. Their lines keep their own name, code, price and GST.
// It leaves the service list, can't go on new invoices and frees its name.
router.delete("/:id", requireActiveSubscription, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid service ID",
      });
    }

    const [result] = await pool.execute(
      `UPDATE services
       SET deleted_at = NOW(), is_active = 0
       WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
      [id, req.user.businessId],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    return res.json({
      success: true,
      message: "Service deleted",
    });
  } catch (error) {
    console.error("Delete service error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to delete service",
    });
  }
});

module.exports = router;
