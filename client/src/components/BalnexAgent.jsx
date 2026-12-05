import { useEffect, useRef } from "react";

// How far the eyes can move, in viewBox units.
const MAX_X = 5;
const MAX_Y = 4;
// The pointer must be this many pixels away for the eyes to move fully.
const FULL_AT = 240;

/**
 * The Balnex agent: two eyes that follow the mouse or finger, and blink now
 * and then.
 * It uses the text colour, so it fits on any background. The eyes stay still
 * for people who ask for less motion.
 */
export default function BalnexAgent({ size = 28, className = "" }) {
  const svg = useRef(null);
  const eyes = useRef(null);

  useEffect(() => {
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let pointer = null;

    const draw = () => {
      frame = 0;
      const box = svg.current?.getBoundingClientRect();
      if (!box || !pointer || !eyes.current) return;

      const dx = pointer.x - (box.left + box.width / 2);
      const dy = pointer.y - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy);
      const reach = Math.min(1, distance / FULL_AT);
      const x = distance ? (dx / distance) * reach * MAX_X : 0;
      const y = distance ? (dy / distance) * reach * MAX_Y : 0;

      // In SVG, CSS pixels are viewBox units.
      eyes.current.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
    };

    const move = (event) => {
      if (still?.matches) return;
      pointer = { x: event.clientX, y: event.clientY };
      // Move the eyes at most once per screen refresh.
      if (!frame) frame = window.requestAnimationFrame(draw);
    };

    // Look straight ahead again when the pointer leaves the window.
    const rest = (event) => {
      if (event.relatedTarget) return;
      pointer = null;
      if (eyes.current) eyes.current.style.transform = "";
    };

    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerout", rest);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", rest);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <svg
      ref={svg}
      viewBox="0 0 40 28"
      width={size}
      height={(size * 28) / 40}
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      className={`shrink-0 overflow-visible ${className}`}
    >
      <g ref={eyes} style={{ transition: "transform 120ms ease-out" }}>
        <g className="balnex-blink">
          <circle cx="10.5" cy="14" r="6.2" strokeWidth="3.2" />
          <circle cx="29.5" cy="14" r="6.2" strokeWidth="3.2" />
        </g>
      </g>
    </svg>
  );
}
