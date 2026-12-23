/**
 * SwimlaneEraBands — selectable era/arc band rows inside the swimlane canvas.
 *
 * Adapted from the preserved draft in ./EraBands.tsx (kept untouched as a
 * draft to revisit). The draft rendered SVG in a scroll-synced sibling with
 * window.innerWidth sizing, hard-coded colors, a 50px minimum width that
 * distorted short bands, and untruncated SVG text. This adapter instead:
 *   - embeds in the existing scroll canvas (positions come from xOf),
 *   - renders real <button>s (keyboard focus, aria-pressed, focus ring),
 *   - uses theme colors (primary) instead of hard-coded hex,
 *   - keeps true calendar width (narrow bands hide their label, keep title),
 *   - truncates labels with CSS instead of overflowing.
 *
 * Saga bands are intentionally absent: Omni has no saga data source yet.
 * Era + arc rows ship first; a saga row can join when data exists.
 */

export type SwimlaneBand = {
  id: string;
  label: string;
  kind: 'era' | 'arc';
  /** Left edge in canvas px (from the swimlane xOf). */
  x: number;
  /** True calendar width in px — never inflated. */
  width: number;
  selected?: boolean;
};

export const SWIMLANE_BAND_ROW_H = 26;
export const SWIMLANE_BANDS_H = SWIMLANE_BAND_ROW_H * 2 + 6;

const LABEL_MIN_WIDTH = 44;
/** Horizontal breathing room required between bands sharing a row. */
const BAND_ROW_GAP_PX = 2;

/**
 * Greedy sub-lane packing for one band row group, mirroring the track-bar
 * packing in swimlaneOverlap.computeSubLanes: sort by left edge, place each
 * band in the first row whose last band has ended, open a new row when all
 * are occupied. Concurrent arcs (career + relationship) therefore stack
 * instead of painting over each other and intercepting each other's clicks.
 * Returns band id -> row index (0-based) plus the row count.
 */
export function packSwimlaneBandRows(bands: SwimlaneBand[]): {
  rowById: Map<string, number>;
  rowCount: number;
} {
  const sorted = [...bands].sort((a, b) => a.x - b.x || b.width - a.width);
  const rowById = new Map<string, number>();
  const rowEnds: number[] = [];
  for (const band of sorted) {
    const end = band.x + Math.max(band.width, 3);
    let row = rowEnds.findIndex((rowEnd) => band.x >= rowEnd + BAND_ROW_GAP_PX);
    if (row === -1) row = rowEnds.length;
    rowEnds[row] = Math.max(rowEnds[row] ?? 0, end);
    rowById.set(band.id, row);
  }
  return { rowById, rowCount: rowEnds.length };
}

/**
 * Canvas height the band rows need. Era rows pack first, arc rows below
 * them; never shorter than the historical two-row reservation so tracks
 * don't jump when only one group is present.
 */
export function swimlaneBandsHeight(
  eraBands: SwimlaneBand[],
  arcBands: SwimlaneBand[],
): number {
  const eraRows = Math.max(1, packSwimlaneBandRows(eraBands).rowCount);
  const arcRows = packSwimlaneBandRows(arcBands).rowCount;
  const arcBase = 2 + eraRows * SWIMLANE_BAND_ROW_H + 2;
  return Math.max(SWIMLANE_BANDS_H, arcBase + arcRows * SWIMLANE_BAND_ROW_H + 2);
}

function BandButton({
  band,
  top,
  onSelect,
}: {
  band: SwimlaneBand;
  top: number;
  onSelect: (band: SwimlaneBand) => void;
}) {
  const width = Math.max(band.width, 3);
  const showLabel = width >= LABEL_MIN_WIDTH;
  const kindLabel = band.kind === 'era' ? 'Life era' : 'Arc';
  return (
    <button
      type="button"
      data-testid={`swimlane-${band.kind}-band-button`}
      data-band-id={band.id}
      aria-pressed={Boolean(band.selected)}
      aria-label={`${kindLabel}: ${band.label}${band.selected ? ' (selected)' : ''}`}
      title={band.label}
      onClick={() => onSelect(band)}
      className={[
        'absolute flex items-center overflow-hidden rounded-md border px-1.5 text-left',
        'text-[10px] font-semibold leading-none transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70',
        band.kind === 'era'
          ? band.selected
            ? 'border-primary/80 bg-primary/45 text-white'
            : 'border-primary/40 bg-primary/20 text-white/85 hover:bg-primary/30'
          : band.selected
            ? 'border-sky-300/80 bg-sky-400/40 text-white'
            : 'border-sky-400/35 bg-sky-500/15 text-white/80 hover:bg-sky-500/25',
      ].join(' ')}
      style={{ left: band.x, top, width, height: SWIMLANE_BAND_ROW_H - 4 }}
    >
      {showLabel && <span className="truncate">{band.label}</span>}
    </button>
  );
}

export function SwimlaneEraBands({
  eraBands,
  arcBands,
  top,
  onSelectEra,
  onSelectArc,
}: {
  eraBands: SwimlaneBand[];
  arcBands: SwimlaneBand[];
  /** Canvas y offset where the band rows start (below the ruler axis). */
  top: number;
  onSelectEra: (eraId: string) => void;
  onSelectArc: (arcId: string) => void;
}) {
  if (eraBands.length === 0 && arcBands.length === 0) return null;
  const eraPacking = packSwimlaneBandRows(eraBands);
  const arcPacking = packSwimlaneBandRows(arcBands);
  const eraRows = Math.max(1, eraPacking.rowCount);
  const arcBase = 2 + eraRows * SWIMLANE_BAND_ROW_H + 2;
  return (
    <div
      data-testid="swimlane-era-bands"
      role="group"
      aria-label="Life eras and arcs. Select an era to filter the timeline; select an arc to open it."
      className="absolute left-0 right-0"
      style={{ top, height: swimlaneBandsHeight(eraBands, arcBands), zIndex: 2 }}
    >
      {eraBands.map((band) => (
        <BandButton
          key={`era-${band.id}`}
          band={band}
          top={2 + (eraPacking.rowById.get(band.id) ?? 0) * SWIMLANE_BAND_ROW_H}
          onSelect={(b) => onSelectEra(b.id)}
        />
      ))}
      {arcBands.map((band) => (
        <BandButton
          key={`arc-${band.id}`}
          band={band}
          top={arcBase + (arcPacking.rowById.get(band.id) ?? 0) * SWIMLANE_BAND_ROW_H}
          onSelect={(b) => onSelectArc(b.id)}
        />
      ))}
    </div>
  );
}
