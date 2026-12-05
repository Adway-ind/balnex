const express = require("express");
const { requireAuth } = require("../middleware/authMiddleware");
const { gstr1Workbook, loadGstr1, readPeriod } = require("../services/gst/gstr1");

const router = express.Router();
router.use(requireAuth);

const badPeriod = (res) =>
  res.status(400).json({
    success: false,
    message: "Choose a month, or a quarter starting in April, July, October or January.",
  });

// GET /api/reports/gstr1?month=YYYY-MM&months=1|3
router.get("/gstr1", async (req, res) => {
  const period = readPeriod(req.query.month, req.query.months ?? 1);
  if (!period) return badPeriod(res);

  try {
    const report = await loadGstr1(req.user.businessId, period);
    return res.json({ success: true, data: report });
  } catch (error) {
    console.error("GSTR-1 report error:", error);
    return res.status(500).json({ success: false, message: "Unable to make the GSTR-1 report." });
  }
});

// GET /api/reports/gstr1/excel?month=YYYY-MM&months=1|3
router.get("/gstr1/excel", async (req, res) => {
  const period = readPeriod(req.query.month, req.query.months ?? 1);
  if (!period) return badPeriod(res);

  try {
    const report = await loadGstr1(req.user.businessId, period);
    if (!report.eligible) {
      return res.status(409).json({
        success: false,
        message: "GSTR-1 is only for shops with a regular GST registration.",
      });
    }

    const file = gstr1Workbook(report);
    const name = `GSTR-1-${report.shop.gstin}-${period.month}${period.months === 3 ? "-quarter" : ""}.xlsx`;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, "-")}"`);
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).send(file);
  } catch (error) {
    console.error("GSTR-1 Excel error:", error);
    return res.status(500).json({ success: false, message: "Unable to make the GSTR-1 Excel file." });
  }
});

module.exports = router;
