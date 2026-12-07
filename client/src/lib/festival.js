import { useEffect, useState } from "react";
import api from "../services/api";

export const FESTIVALS = [
  "ONAM",
  "VISHU",
  "DIWALI",
  "CHRISTMAS",
  "NEW_YEAR",
  "REPUBLIC_DAY",
  "INDEPENDENCE_DAY",
];

const NAMES = {
  ONAM: "Onam",
  VISHU: "Vishu",
  DIWALI: "Diwali",
  CHRISTMAS: "Christmas",
  NEW_YEAR: "New Year",
  REPUBLIC_DAY: "Republic Day",
  INDEPENDENCE_DAY: "Independence Day",
};

/**
 * The festival and offer the main website shows today, from the admin panel.
 * `?festival=DIWALI` in the address shows that festival's look instead, to
 * check it before its dates; it changes nothing for anyone else.
 */
export function useFestival() {
  const [state, setState] = useState({ theme: null, offer: null });

  useEffect(() => {
    let active = true;
    const preview = new URLSearchParams(window.location.search)
      .get("festival")
      ?.toUpperCase();

    api
      .get("/site/festival")
      .then(({ data }) => {
        if (!active || !data?.success) return;
        const theme =
          preview && FESTIVALS.includes(preview)
            ? {
                key: preview,
                name: NAMES[preview],
                headline: `Happy ${NAMES[preview]}!`,
                message: "This is a preview of the festival look.",
                ...(data.theme?.key === preview ? data.theme : {}),
              }
            : data.theme;
        setState({ theme, offer: data.offer });
      })
      // The website just keeps its normal look.
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  return state;
}

export function formatOfferEnd(day) {
  if (!day) return "";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
}
