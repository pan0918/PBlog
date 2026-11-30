export type TimedLyric = {
  time: number;
  text: string;
};

export type ParsedLyrics = {
  lines: TimedLyric[];
  /** False when the text has no timestamps; its lines then carry time -1. */
  synced: boolean;
};

const LRC_TIMESTAMP = /\[(\d{2,}):(\d{2})(?:[.:](\d{2,3}))?\]/g;

// Accepts [mm:ss], [mm:ss.xx] and [mm:ss:xx], and several timestamps on one
// line ("[00:12.00][01:30.00]chorus"). Lyrics without any timestamp are kept
// as plain lines so they can still be read.
export function parseLrc(lrc: string | null | undefined): ParsedLyrics {
  if (!lrc) return { lines: [], synced: false };

  const rawLines = lrc.split("\n");
  const lines: TimedLyric[] = [];
  for (const line of rawLines) {
    const text = line.replace(LRC_TIMESTAMP, "").trim();
    if (!text) continue;
    for (const match of line.matchAll(LRC_TIMESTAMP)) {
      const fraction = match[3] ? parseFloat(`0.${match[3]}`) : 0;
      lines.push({ time: parseInt(match[1], 10) * 60 + parseInt(match[2], 10) + fraction, text });
    }
  }

  if (lines.length > 0) {
    return { lines: lines.sort((a, b) => a.time - b.time), synced: true };
  }
  return {
    lines: rawLines.map((line) => line.trim()).filter(Boolean).map((text) => ({ time: -1, text })),
    synced: false,
  };
}

// Move the next line into focus shortly before its vocal starts, like mainstream players.
export const LYRIC_DISPLAY_LEAD_SECONDS = 0.3;

export function getActiveLyricIndex(
  lyrics: TimedLyric[],
  currentTime: number,
  leadSeconds = LYRIC_DISPLAY_LEAD_SECONDS,
): number {
  if (!Number.isFinite(currentTime) || lyrics.length === 0) return -1;

  const displayTime = currentTime + leadSeconds;
  for (let index = lyrics.length - 1; index >= 0; index -= 1) {
    if (displayTime >= lyrics[index].time) return index;
  }
  return -1;
}

export function getNextLyricDelayMs(
  lyrics: TimedLyric[],
  currentTime: number,
  leadSeconds = LYRIC_DISPLAY_LEAD_SECONDS,
): number | null {
  const activeIndex = getActiveLyricIndex(lyrics, currentTime, leadSeconds);
  const nextLyric = lyrics[activeIndex + 1];
  if (!nextLyric) return null;

  return Math.max(
    0,
    Math.round((nextLyric.time - currentTime - leadSeconds) * 1000),
  );
}
