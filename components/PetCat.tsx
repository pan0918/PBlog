"use client";
import { useEffect, useId, useRef } from 'react';

export type PetMood = 'idle' | 'happy' | 'talk' | 'think' | 'sleep';

// Siamese colouring for 煤球: cream fur, coal-dark points, blue eyes.
const FUR = '#F6EBDD';
const FUR_SHADE = '#E6D2BA';
const POINTS = '#3A2E2B';
const EYE_LINE = '#1E1715';

const MAX_GAZE_X = 1.1;
const MAX_GAZE_Y = 0.9;
/** Pointer distance (px) at which the eyes reach their furthest position. */
const GAZE_REACH = 220;

interface PetCatProps {
  mood: PetMood;
  /** Only the head, for chat avatars and the phone button. */
  face?: boolean;
  /** No looping animations, e.g. for avatars repeated down a chat. */
  still?: boolean;
  /** Pupils follow the mouse pointer. */
  gaze?: boolean;
  className?: string;
}

/**
 * 煤球 drawn as layered SVG. Moods and idle motion live in app/globals.css
 * ("煤球, the pet cat") and only animate transform and opacity.
 */
export default function PetCat({ mood, face = false, still = false, gaze = false, className = '' }: PetCatProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const gazeRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!gaze || !window.matchMedia('(pointer: fine)').matches) return;
    if (document.documentElement.classList.contains('effects-static')) return;
    let frame = 0;
    let pointer: { x: number; y: number } | null = null;

    const look = () => {
      frame = 0;
      const svg = svgRef.current;
      const eyes = gazeRef.current;
      if (!svg || !eyes || !pointer) return;
      const rect = svg.getBoundingClientRect();
      const dx = pointer.x - (rect.left + rect.width / 2);
      const dy = pointer.y - (rect.top + rect.height * 0.4);
      const distance = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, distance / GAZE_REACH);
      eyes.style.transform = `translate(${(dx / distance) * MAX_GAZE_X * reach}px, ${(dy / distance) * MAX_GAZE_Y * reach}px)`;
    };
    const onMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(look);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [gaze]);

  return (
    <svg
      ref={svgRef}
      viewBox={face ? '12 5 40 40' : '0 0 64 64'}
      className={`pet-cat ${still ? 'pet-cat--still' : ''} ${className}`}
      data-mood={mood}
      aria-hidden="true"
      fill="none"
    >
      <defs>
        <linearGradient id={`${id}-fur`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={FUR} />
          <stop offset="100%" stopColor={FUR_SHADE} />
        </linearGradient>
        <radialGradient id={`${id}-mask`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={POINTS} stopOpacity="0.72" />
          <stop offset="50%" stopColor={POINTS} stopOpacity="0.42" />
          <stop offset="100%" stopColor={POINTS} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-iris`} cx="45%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#B9E6FA" />
          <stop offset="100%" stopColor="#4FA7D8" />
        </radialGradient>
      </defs>

      {!face && <ellipse className="pet-shadow" cx="32" cy="60.6" rx="15" ry="2.3" fill="#1c1410" opacity="0.18" />}

      <g className="pet-hop">
        {!face && (
          <g className="pet-tail">
            <path d="M41 55.5 C50 56.5 56 50.5 54.2 41.5 C53.4 37.4 50.2 35.6 48.6 37.6" className="pet-points-stroke" stroke={POINTS} strokeWidth="4.2" strokeLinecap="round" />
          </g>
        )}

        {!face && (
          <g className="pet-body">
            <path d="M19.5 59 C17.5 49 21.5 38.5 32 38.5 C42.5 38.5 46.5 49 44.5 59 Z" fill={`url(#${id}-fur)`} />
            <ellipse cx="32" cy="48.5" rx="6.2" ry="7.5" fill="#FFF8EF" opacity="0.9" />
            <ellipse cx="26.8" cy="58.6" rx="3.7" ry="2.4" className="pet-points" fill={POINTS} />
            <ellipse cx="37.2" cy="58.6" rx="3.7" ry="2.4" className="pet-points" fill={POINTS} />
            <path d="M26 57.9 v1.2 M27.6 57.9 v1.2 M36.4 57.9 v1.2 M38 57.9 v1.2" stroke="#5E4D48" strokeWidth="0.5" strokeLinecap="round" />
          </g>
        )}

        <g className="pet-upper">
          <g className="pet-head">
            <g className="pet-ear pet-ear-left">
              <path d="M17.5 22.5 L19.4 9.6 Q20.2 7.7 21.8 9 L29 16.6 Z" className="pet-points" fill={POINTS} />
              <path d="M19.7 18.6 L20.8 12 L25.7 16.7 Z" fill="#D9928F" opacity="0.85" />
            </g>
            <g className="pet-ear pet-ear-right">
              <path d="M46.5 22.5 L44.6 9.6 Q43.8 7.7 42.2 9 L35 16.6 Z" className="pet-points" fill={POINTS} />
              <path d="M44.3 18.6 L43.2 12 L38.3 16.7 Z" fill="#D9928F" opacity="0.85" />
            </g>

            <ellipse cx="32" cy="27.5" rx="16.6" ry="13.6" fill={`url(#${id}-fur)`} />
            <ellipse cx="32" cy="29.4" rx="12.6" ry="9.8" fill={`url(#${id}-mask)`} />
            <ellipse cx="20.4" cy="32" rx="2.4" ry="1.3" fill="#F4A3A0" opacity="0.5" />
            <ellipse cx="43.6" cy="32" rx="2.4" ry="1.3" fill="#F4A3A0" opacity="0.5" />

            <g className="pet-eyes">
              <g className="pet-eyes-open">
                <ellipse cx="25.5" cy="26.6" rx="3.4" ry="3.8" fill={`url(#${id}-iris)`} stroke="#2C6688" strokeWidth="0.45" />
                <ellipse cx="38.5" cy="26.6" rx="3.4" ry="3.8" fill={`url(#${id}-iris)`} stroke="#2C6688" strokeWidth="0.45" />
                <g ref={gazeRef} className="pet-gaze">
                  <g className="pet-pupils">
                    <ellipse cx="25.7" cy="27" rx="1.5" ry="2.6" fill="#141C29" />
                    <ellipse cx="38.7" cy="27" rx="1.5" ry="2.6" fill="#141C29" />
                  </g>
                </g>
                <circle cx="24.5" cy="25.2" r="1.05" fill="#fff" />
                <circle cx="37.5" cy="25.2" r="1.05" fill="#fff" />
                <circle cx="26.6" cy="28.3" r="0.45" fill="#fff" opacity="0.8" />
                <circle cx="39.6" cy="28.3" r="0.45" fill="#fff" opacity="0.8" />
              </g>
              <path className="pet-eyes-happy" d="M22.4 27.6 Q25.5 23.4 28.6 27.6 M35.4 27.6 Q38.5 23.4 41.6 27.6" stroke={EYE_LINE} strokeWidth="1.6" strokeLinecap="round" />
              <path className="pet-eyes-sleep" d="M22.4 26.6 Q25.5 29.2 28.6 26.6 M35.4 26.6 Q38.5 29.2 41.6 26.6" stroke={EYE_LINE} strokeWidth="1.5" strokeLinecap="round" />
            </g>

            <path d="M30.4 30.6 Q32 29.9 33.6 30.6 Q32.9 32.2 32 32.5 Q31.1 32.2 30.4 30.6 Z" fill="#E7A09C" />
            <path className="pet-mouth-closed" d="M32 32.5 Q32 34.2 30.1 34.4 M32 32.5 Q32 34.2 33.9 34.4" stroke="#F1DCCB" strokeWidth="0.8" strokeLinecap="round" />
            <g className="pet-mouth-open">
              <ellipse cx="32" cy="34.5" rx="1.7" ry="1.4" fill="#6E2A31" />
              <ellipse cx="32" cy="35.3" rx="1" ry="0.55" fill="#F08B95" />
            </g>

            <path d="M16.6 29.4 L8.8 28.1 M16.6 31.5 L9.3 32.3 M47.4 29.4 L55.2 28.1 M47.4 31.5 L54.7 32.3" stroke="#9C8877" strokeWidth="0.7" strokeLinecap="round" opacity="0.8" />
          </g>

          {!face && (
            <g className="pet-collar">
              <path d="M21.2 37.6 Q32 42.6 42.8 37.6" stroke="#E0565B" strokeWidth="2.2" strokeLinecap="round" />
              <g className="pet-bell">
                <circle cx="32" cy="41" r="1.65" fill="#F6C453" stroke="#C9952E" strokeWidth="0.4" />
                <path d="M31.2 41.4 h1.6" stroke="#9A6E1E" strokeWidth="0.35" strokeLinecap="round" />
              </g>
            </g>
          )}
        </g>
      </g>

      {!face && (
        <g className="pet-zzz" fill="#8C8FD8" fontWeight="700" fontFamily="ui-sans-serif, system-ui, sans-serif">
          <text x="45" y="15" fontSize="5">z</text>
          <text x="49" y="10" fontSize="6">z</text>
          <text x="53.5" y="5.5" fontSize="7">Z</text>
        </g>
      )}
    </svg>
  );
}
