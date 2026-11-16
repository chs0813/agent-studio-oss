/**
 * Classes every Studio details pane puts on its scrolling content box (private chat, Room, run).
 *
 * Why one shared string: the pane is user-resizable, and each surface that fills it used to decide
 * for itself what happens to a line wider than the pane. They disagreed, and in a narrow pane long
 * titles ran under their own badges or off the edge. Three rules cover the lot:
 * - `overflow-x-hidden`: the pane scrolls vertically only; nothing may add a sideways scrollbar.
 * - `[overflow-wrap:anywhere]`: inherited, so long identifiers, paths and titles wrap in place.
 * - a single-column grid that may shrink: a plain `grid` sizes its one column to its widest item,
 *   so a `truncate` inside it never sees a limit. Grids that name their own columns are left alone.
 */
export const DETAILS_CONTENT_GUARD =
  'min-w-0 overflow-x-hidden [overflow-wrap:anywhere] [&_.grid:not([class*=grid-cols])]:grid-cols-[minmax(0,1fr)]'
