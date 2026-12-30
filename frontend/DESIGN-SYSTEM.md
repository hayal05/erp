# ERP screen design standard — phase 1

All management and portal screens use the same foundational geometry in day and
night mode. The palette changes; dimensions, icons, layout and workflows do not.

## Shared primitives

Use the custom properties in `src/styles.css` rather than inventing sizes for
each module. Screen-only refinements and the day/night palettes are in
`src/screen-theme.css`; print keeps the base styles.

| Primitive | Value |
| --- | --- |
| Spacing scale | 4 / 8 / 12 / 16 px (`--space-xs` through `--space-lg`) |
| Card / dialog radius | 12 px (`--radius`) |
| Screen control radius | 8 px (`--radius-sm`) |
| Regular / compact control minimum height | 36 / 32 px (`--tap`, `--control-sm`) |
| Small viewport or coarse pointer | 44 px minimum for both control sizes |
| Body type | 15 px, system font |
| Page / section / subheading | 1.45 / 1.1 / 1 rem |
| Screen button and input type | 0.9 rem, 1.4 line height |
| Screen table / in-table badge type | 0.8125 / 0.75 rem (13 / 12 px) |
| Card / dialog padding | 12 / 16 px |

Use the shared Button, Field, Table, Badge and Modal components. The regular
button uses 12 px horizontal padding on screen; compact buttons retain 10 px.
Use theme text, surface, border, input-border, accent and focus tokens.
Semantic error summaries and status chips use matching tinted surfaces.

## Semantic status palette

Use the canonical Badge tones, never raw color names or unstyled custom badges.

| Tone | Meaning |
| --- | --- |
| ok | Active, successful, completed, paid or repaid |
| warn | Pending action, incomplete, late or paused |
| danger | Rejected, suspended, terminated, failed or absent |
| info | Informational or intermediate state |
| neutral | Draft, inactive, archived, not applicable or unknown |

Keep each domain's status text and workflow meaning independent of its color.
For example, an approved staff loan remains informational until disbursed.
Shared status mappings in `src/components/statusTone.js` cover letters, loans,
payroll and vacancy applications. Attendance uses its existing shared
`STATUS_TONE` mapping. Badge text is always retained; color alone is not a
status indicator. Legacy success/warning names are normalized for safety.

## Scope and later phases

Phase 1 establishes the component-level foundation. Existing module-specific
table densities, toolbar layouts, tabs, row actions, page layouts, dashboard
charts and navigation remain unchanged. Later phases standardize these using
the shared primitives. Preserve existing icons, permissions, business logic,
print formats and supported touch targets. Test both themes alongside the
offline render and unit suites, and perform live desktop/mobile browser QA
before asserting visual parity.

## Phase 2: page layout

Use `PageHeading` for list and management page titles; supplementary metadata
and navigation belong in its metadata/actions slots. Keep the dashboard,
printed documents and other specialized views in their purpose-built layouts.

Use `PageToolbar` for search, filters, and primary actions (in that DOM order).
Search is wider than a regular filter. The last action is aligned right; all
controls wrap within the available content width, not the outer viewport.
Maintain existing labels, permissions, handlers and icons. Keep embedded
dialog controls and specialized analytics forms where their layouts are
intentional.

Use `SectionTabs` for mutually exclusive view selectors. It has one segmented
appearance and uses theme palette tokens in both themes. Selectable options
must be restricted to available sections. Arrow Left/Right, Home and End
navigate and activate options; regular button groups retain native keyboard
access, while named tabpanels use tablist roles and roving tab stops.
Do not use it for page links, unrelated buttons or ordinary filters.

## Phase 3: data tables and pagination

Use the shared `Table` for navigable data. All screen tables have sharp
rectangular boundaries and 13 px type with a 1.4 line height. Compact density
uses 3 px vertical / 8 px horizontal cell padding in both headers and rows.
The `standard` option uses 4 / 12 px; `embedded` uses 2 / 6 px. The allowance
and benefit grids use compact vertical padding at every screen size, preserving
their established horizontal alignment. Table controls on wide fine-pointer
screens have a 26 px minimum height; narrow screens and touch input retain
44 px controls. Non-table controls, cards and printed document styles keep
their established geometry. Use scrollable wrappers and retain necessary
minimum widths for wide financial or operational tables rather than clipping
important information.

Use `align: 'num'` for right-aligned numeric data and `align: 'action'` only
for actual control columns. Both preserve any additional column class. Keep
primary IDs/codes, existing columns and cell content intact.

Use `RowActions` to consolidate two or more competing secondary actions in
the employee-style ellipsis menu. Keep one common direct action visible when
helpful (e.g. Job grades, training Details, Assignments); keep essential
decisions such as leave Approve/Reject and specialized photo/upload controls
direct. Keep permission filters, disabled states and confirmation workflows
at the call sites. Shared menus close on selection, outside interaction,
escape, scrolling or resize. Arrow Up/Down and Home/End navigate enabled
items. Reuse the existing employee menu design and icons.

Use the shared `Pager`: numbered pages by default (bounded window, first and
last pages, ellipses), consistent result count, Previous/Next, and active
page indication. Keep existing API page sizes, query state and loading
behavior. Controls wrap at narrow widths and retain the existing touch
target minimum. Live browser visual/interaction QA remains necessary.

## Phase 4: forms, dialogs and confirmations

Use `Modal` for the existing dialog workflows. On screen it supplies a
consistent header, independently scrollable body and separated action footer.
Use the existing footer order, form IDs, submit handlers and busy states;
never move a submit action outside its form association. Short viewports
fall back to scrolling the entire dialog to keep compact-height layouts usable.
Use `confirmation` for short decision dialogs; `wide` still takes precedence
for detailed decisions. Keep original action labels, icon choices, risk
variants, reason fields and messages. Do not infer business actions from
their display names. Only the topmost dialog handles Escape and Tab; scroll
lock persists until the last dialog closes.

Use `Field` for labeled inputs, select controls and text areas. The required
indicator reflects the existing native required property only. Hints and
errors stay adjacent to their controls and are linked through accessible
descriptions, including caller-supplied IDs. Form-level `.form-error` notices
retain their existing text, list formatting and alert semantics. Use
`FormSection` for meaningful groups of related fields in longer forms: compact
unboxed fieldsets, legible legends, shared responsive two-column grids where
appropriate. Preserve the existing employee form sections and specialized
embedded tables or pickers. Do not add new validation or change any data entry
or submission rules. Test screen geometry, touch sizing and keyboard focus in
both themes on a live browser before claiming visual parity.

## Phase 5: data feedback and loading states

Use `Skeleton` for initial loading states and avoid displaying fabricated data
or interactive placeholders. Preserve the dashboard and specialized image/QR
loading layouts. Place a live status outside any busy subtree so the current
loading message can be announced. Shared tables use skeleton rows for initial
loading, keep existing records during a refresh with a compact Updating status,
and use explicit error or empty feedback when the request completes. Preserve
table columns, selection, pagination, density, and existing error precedence.
Pass explicit request loading and error states to `Pager` (separately from
other disabled reasons), so it never treats a pending or failed fetch as an
empty result. Keep page numbers, counts on successful loads and page sizes.

Use `ErrorState` for data-fetch failures (not form validation). Render the
original error message and a consistent Try again button only if a retry
handler exists. Use `EmptyState` for genuine empty results; preserve the
search/filter-specific copy and never introduce fake results or misleading
actions. Compact table feedback aligns near the leading edge so it remains
reachable in horizontally scrolling tables. Use the titled panel option for
existing larger empty analytics views; it preserves their original meaning
and explanatory text. Keep validation errors in the Phase 4 field/form
presentation, distinct from data loading failures.

Use the shared `ToastProvider` for completed action notifications. Keep the
existing message, X icon, severity, four-notification cap and base durations.
Visible type labels provide a non-color cue. Stable polite/assertive live
regions announce informational/success and error messages separately. Hover
or keyboard focus pauses the remaining timeout; dismissal, eviction and
unmount release timers. Long feedback wraps rather than overflowing, and
both themes retain the same compact geometry. Keep existing underlying
network requests, permissions and business decisions intact. Live-browser
visual/interaction checks (including assistive technology) remain necessary.

## Phase 6: responsive layout and keyboard navigation

Keep the existing management desktop sidebar and mobile drawer at the
900 px breakpoint; do not hide or replace authorized navigation items.
When the drawer is open, make the other shell regions inert, supply a
visible text close action, move focus inside, and contain Tab/Shift+Tab.
Escape or scrim dismissal returns focus to the menu trigger; navigation
moves it to the main content; a resize to desktop returns it to the active
sidebar link. Release inert state and event listeners when the drawer closes
or the shell unmounts. Continue to enforce all existing navigation permission
filters and the locked QR-only layout.

Keep the employee portal's existing desktop sidebar (fine-pointer,
hover-capable, at 769 px and above) and scrollable bottom navigation otherwise.
On navigation reset the actual scrolling owner and bring any off-screen
active bottom-navigation tab into view without scrolling the whole document.
Use scroll padding to protect keyboard focus from the fixed audit footer and
mobile navigation, and keep portal notifications above the mobile tab strip.

Use named content-width containers for narrow shared toolbar/heading/form
layout, not just viewport width; preserve the one-row toolbar where room is
available. Small or short-height dialogs use safe-area-aware outer spacing
and keep the existing short-viewport scroll fallback. Keep wide financial
tables scrollable within their wrappers (never discard columns), maintain
the compact allowance/benefit table geometry and use larger touch targets
only where needed. Make the training employee-selection checkbox label a
touch-sized target on small/coarse-pointer screens.

Screen breakpoints, control dimensions and focus styles apply equally to day
and night modes. Retain existing icons, printed reports/payslips, sidebar
content and action semantics. Test navigation/focus logic and named screen
breakpoints with the unit suite in addition to offline page renders. Browser
verification at representative phone, tablet, laptop, and desktop sizes in
both themes is still mandatory before claiming pixel-level responsive parity.

### Live acceptance checklist (pending in a browser-capable environment)

- 320 × 568 and 390 × 844 touch phone: drawer open/close/Tab cycle, active
  portal bottom tab, long labels, compact controls, safe areas, no document
  horizontal overflow; wide tables scroll inside their wrappers.
- 768 × 1024 touch tablet and 900 × 600 landscape: management drawer,
  portal bottom tabs, expanded audit bar, scrolling dialog forms and sticky
  action footers; rotate between portrait and landscape.
- 901 × 600 and 1024 × 768 fine-pointer laptop: resize while drawer is open,
  continuous desktop navigation, focus restored to an actual visible link,
  no background inert state after closing.
- 1440 × 900 fine-pointer desktop: dashboard pane proportions, compact
  employee and attachment tables, HR/Finance and portal sidebar focus,
  reports and payroll; verify existing print layouts separately.
- Repeat with day/night themes, long employee/department names, keyboard-only
  navigation, reduced motion, and 200% browser zoom. Confirm that hidden
  navigation does not receive focus and locked QR sessions reveal no new
  management controls. Verify screen-reader drawer announcements and live
  statuses; unit simulation isn't a substitute for browser/AT verification.
