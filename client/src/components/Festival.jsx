import { Sparkles } from "lucide-react";
import { formatOfferEnd } from "../lib/festival";

// Fixed "random" numbers, so the decorations look the same on every visit.
const seeded = (count, seed) => {
  let value = seed;
  return Array.from({ length: count }, () => {
    value = (value * 9301 + 49297) % 233280;
    return value / 233280;
  });
};

const SNOW = "#ffffff";
const CONFETTI = ["#f5d06f", "#ff6b6b", "#4ecdc4", "#ffffff", "#a78bfa"];
const PETALS = ["#ffd400", "#f7c22b", "#ff9f1c", "#fde68a"];

/** Things that fall slowly down the hero: snow, confetti or petals. */
function Falling({ kind, count = 26 }) {
  const r = seeded(count * 5, kind.length * 97);

  return Array.from({ length: count }, (_, i) => {
    const [x, delay, speed, size, drift] = r.slice(i * 5, i * 5 + 5);
    // Half as many on phones, so the headline stays easy to read.
    const fewer = i % 2 ? " hidden sm:block" : "";
    const style = {
      left: `${x * 100}%`,
      animationDelay: `${-delay * 14}s`,
      animationDuration: `${9 + speed * 10}s`,
      "--drift": `${(drift - 0.5) * 120}px`,
      "--turn": `${(drift - 0.5) * 720}deg`,
    };

    if (kind === "snow") {
      const s = 3 + size * 5;
      return (
        <span
          key={i}
          className={`festival-fall rounded-full${fewer}`}
          style={{ ...style, width: s, height: s, background: SNOW, opacity: 0.35 + size * 0.5 }}
        />
      );
    }
    if (kind === "confetti") {
      return (
        <span
          key={i}
          className={`festival-fall rounded-[1px]${fewer}`}
          style={{
            ...style,
            width: 5 + size * 4,
            height: 9 + size * 6,
            background: CONFETTI[i % CONFETTI.length],
            opacity: 0.8,
          }}
        />
      );
    }
    // Petals.
    const s = 8 + size * 8;
    return (
      <span
        key={i}
        className={`festival-fall${fewer}`}
        style={{
          ...style,
          width: s,
          height: s * 0.6,
          borderRadius: "50% 50% 50% 0",
          background: PETALS[i % PETALS.length],
          opacity: 0.75,
        }}
      />
    );
  });
}

function Twinkles({ color = "#fff4c2", count = 18 }) {
  const r = seeded(count * 3, 11);
  return Array.from({ length: count }, (_, i) => {
    const [x, y, d] = r.slice(i * 3, i * 3 + 3);
    return (
      <svg
        key={i}
        viewBox="0 0 10 10"
        className="festival-twinkle absolute"
        style={{
          left: `${x * 100}%`,
          top: `${y * 85}%`,
          width: 8 + d * 10,
          animationDelay: `${-d * 2.4}s`,
        }}
      >
        <path d="M5 0 L6 4 L10 5 L6 6 L5 10 L4 6 L0 5 L4 4 Z" fill={color} />
      </svg>
    );
  });
}

/** An oil lamp with a flickering flame. */
function Diya({ className, style }) {
  return (
    <svg viewBox="0 0 64 44" className={className} style={style}>
      <ellipse cx="32" cy="18" rx="10" ry="14" fill="#ffd166" opacity="0.25" />
      <path className="festival-flame" d="M32 4 C37 12 37 18 32 22 C27 18 27 12 32 4 Z" fill="#ffb703" />
      <path className="festival-flame" d="M32 10 C34.5 14 34.5 18 32 20 C29.5 18 29.5 14 32 10 Z" fill="#fff3b0" />
      <path d="M6 24 H58 C56 36 46 42 32 42 C18 42 8 36 6 24 Z" fill="#c2410c" />
      <path d="M6 24 H58 C57 28 54 30 50 31 H14 C10 30 7 28 6 24 Z" fill="#ea580c" />
      <circle cx="20" cy="34" r="2" fill="#fde68a" />
      <circle cx="32" cy="36" r="2" fill="#fde68a" />
      <circle cx="44" cy="34" r="2" fill="#fde68a" />
    </svg>
  );
}

/** A flower carpet, drawn as rings of petals. */
function Pookalam({ className }) {
  const rings = [
    { r: 92, n: 24, color: "#f59e0b" },
    { r: 72, n: 20, color: "#fde047" },
    { r: 54, n: 16, color: "#ef4444" },
    { r: 36, n: 12, color: "#ffffff" },
    { r: 20, n: 8, color: "#f97316" },
  ];
  return (
    <svg viewBox="-110 -110 220 220" className={className}>
      <g className="festival-spin">
        <circle r="104" fill="#14532d" />
        {rings.map((ring) =>
          Array.from({ length: ring.n }, (_, i) => (
            <ellipse
              key={`${ring.r}-${i}`}
              cx="0"
              cy={-ring.r}
              rx={ring.r / 7 + 3}
              ry={ring.r / 4 + 4}
              fill={ring.color}
              transform={`rotate(${(360 / ring.n) * i})`}
            />
          )),
        )}
        <circle r="10" fill="#facc15" />
      </g>
    </svg>
  );
}

/** Golden kanikonna flowers hanging from a branch. */
function Konna({ className }) {
  const r = seeded(60, 5);
  return (
    <svg viewBox="0 0 200 180" className={className}>
      <path d="M0 8 C60 2 120 14 200 6" stroke="#4d3b12" strokeWidth="4" fill="none" />
      {[30, 80, 130, 175].map((x, k) => (
        <g key={x} className="festival-sway" style={{ animationDelay: `${-k}s` }}>
          <path d={`M${x} 8 L${x} ${120 + k * 10}`} stroke="#6b8e23" strokeWidth="1.5" />
          {Array.from({ length: 14 }, (_, i) => (
            <circle
              key={i}
              cx={x + (r[k * 14 + i] - 0.5) * 18}
              cy={20 + i * (7 + k)}
              r={4 + r[k * 14 + i] * 2.5}
              fill={i % 3 ? "#ffd400" : "#facc15"}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

function Chakra({ className }) {
  return (
    <svg viewBox="-50 -50 100 100" className={className}>
      <g className="festival-spin" fill="none" stroke="#9fb3ff">
        <circle r="46" strokeWidth="4" />
        <circle r="7" fill="#9fb3ff" />
        {Array.from({ length: 24 }, (_, i) => (
          <line key={i} x1="0" y1="0" x2="0" y2="-44" strokeWidth="1.6" transform={`rotate(${i * 15})`} />
        ))}
      </g>
    </svg>
  );
}

function Star({ className }) {
  return (
    <svg viewBox="0 0 100 100" className={className}>
      <circle cx="50" cy="50" r="30" fill="#f2c14e" opacity="0.18" className="festival-twinkle" />
      <path d="M50 8 L61 38 L94 38 L67 57 L77 90 L50 70 L23 90 L33 57 L6 38 L39 38 Z" fill="#f2c14e" />
    </svg>
  );
}

/** Decorations behind the hero for the festival. */
export function FestivalDecor({ festival }) {
  if (!festival) return null;

  let content = null;
  switch (festival) {
    case "CHRISTMAS":
      content = (
        <>
          <Falling kind="snow" count={40} />
          <Star className="absolute left-[41%] top-40 hidden w-12 opacity-90 lg:block" />
        </>
      );
      break;
    case "NEW_YEAR":
      content = (
        <>
          <Falling kind="confetti" count={34} />
          <Twinkles color="#f5d06f" />
        </>
      );
      break;
    case "DIWALI":
      content = (
        <>
          <Twinkles color="#ffd166" count={22} />
          <div className="absolute inset-x-0 bottom-3 flex justify-around px-4 opacity-95">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <Diya key={i} className={`w-12 sm:w-14 ${i > 3 ? "hidden md:block" : ""}`} />
            ))}
          </div>
        </>
      );
      break;
    case "ONAM":
      content = (
        <>
          <Falling kind="petals" count={20} />
          <Pookalam className="absolute -bottom-24 -left-24 w-72 opacity-40 sm:w-96" />
        </>
      );
      break;
    case "VISHU":
      content = (
        <>
          <Falling kind="petals" count={22} />
          <Konna className="absolute -top-2 right-0 hidden w-72 opacity-80 lg:block" />
        </>
      );
      break;
    case "REPUBLIC_DAY":
    case "INDEPENDENCE_DAY":
      content = (
        <>
          <Chakra className="absolute -bottom-20 -right-16 w-80 opacity-15" />
          <Twinkles color="#ffffff" count={10} />
        </>
      );
      break;
    default:
      return null;
  }

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {content}
    </div>
  );
}

/** The greeting strip above the menu bar, with the offer if there is one. */
export function FestivalBanner({ theme, offer }) {
  if (!theme && !offer) return null;
  const tricolour = theme?.key === "REPUBLIC_DAY" || theme?.key === "INDEPENDENCE_DAY";

  return (
    <div className="relative z-[60] px-4 pt-3 sm:px-6">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-xl border border-white/15 bg-white/10 text-sm text-white shadow-lg backdrop-blur-md">
        {tricolour && (
          <div aria-hidden="true" className="flex h-1">
            <span className="flex-1 bg-[#ff9933]" />
            <span className="flex-1 bg-white" />
            <span className="flex-1 bg-[#138808]" />
          </div>
        )}
        <div className="flex flex-col items-start gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Sparkles size={16} className="shrink-0 text-marigold-400" aria-hidden="true" />
            {theme && <strong className="font-bold">{theme.headline}</strong>}
            {theme?.message && <span className="text-white/80">{theme.message}</span>}
            {!theme && offer && <strong className="font-bold">{offer.name}</strong>}
          </p>
          {offer && (
            <a
              href="#pricing"
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-marigold-400 px-3 py-1.5 text-xs font-bold text-brand-950 transition hover:bg-marigold-300"
            >
              {theme ? `${offer.name}: ` : ""}
              {offer.label}
              {offer.ends_on && (
                <span className="font-semibold opacity-75">
                  · ends {formatOfferEnd(offer.ends_on)}
                </span>
              )}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
