// Public information for the main website.

const express = require("express");
const pool = require("../config/db");
const {
  currentTheme,
  indiaToday,
  loadLiveOffers,
  offerLabel,
  readTheme,
} = require("../services/offers");

const router = express.Router();

// GET /api/site/festival
// The festival the website shows today, and the offer for its banner. The
// offer is the festival's own offer, or any other offer that's on, or null.
router.get("/festival", async (req, res) => {
  const today = indiaToday();
  let theme = null;

  try {
    const [rows] = await pool.execute(
      `SELECT festival_key, name, starts_on, ends_on, is_enabled, is_forced,
              headline, message
         FROM festival_themes
        WHERE is_enabled = 1`,
    );
    theme = currentTheme(rows.map(readTheme), today);
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") {
      console.error("Festival theme error:", error.message);
    }
  }

  const offers = await loadLiveOffers(pool, today);
  const offer =
    (theme && offers.find((item) => item.festival_key === theme.festival_key)) ||
    offers.sort((a, b) => a.ends_on.localeCompare(b.ends_on))[0] ||
    null;

  res.set("Cache-Control", "public, max-age=300");
  return res.json({
    success: true,
    theme: theme && {
      key: theme.festival_key,
      name: theme.name,
      headline: theme.headline,
      message: theme.message,
      ends_on: theme.ends_on,
    },
    offer: offer && {
      id: offer.id,
      name: offer.name,
      label: offerLabel(offer),
      description: offer.description,
      ends_on: offer.ends_on,
      festival_key: offer.festival_key,
    },
  });
});

module.exports = router;
