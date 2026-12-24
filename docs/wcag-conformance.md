# WCAG 2.2 A and AA conformance map

This map gives the status of every WCAG 2.2 Level A and AA success criterion for the documentation
site, with the evidence for each. An automated scan is not enough to claim conformance: axe cannot
decide most of these criteria.

**The site does not fully conform yet.** Of 55 criteria, 37 are met, 17 do not apply and 1 is not
met: 3.1.2 Language of Parts, on the translated builds only. The English site has no known failure.

## Scope

- **Covered:** home, docs and guides, schema explorer, Numbers, Ecosystem, FAQ, Updates, survey
  results and the 404 page, in five locales and four palettes.
- **Not built yet:** the survey form, the config wizard, the search interface and wallet connection.
  Rows marked **Reopen** or **Recheck** depend on them. The change that ships one of these updates
  its rows.
- 4.1.1 Parsing is not listed. WCAG 2.2 removed it.

## How it was checked

Test files are under `docs/test/` and run in CI. axe runs with the WCAG 2.0, 2.1 and 2.2 A and AA
rules in those suites.

M1 to M6 cover what axe cannot decide. They were last run on 2026-12-24 against the development
build at `ae2ba75c`, in Chromium 141. They were scripted browser procedures with the results and
screenshots reviewed afterwards. **No one has yet listened to the site with a screen reader**, so
no row relies on that.

| Check        | Procedure                                                                                                                                                                                                                                     | Result                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| M1 Markup    | Parse every built page: language, titles, headings, tables, images, names, repeated navigation, inbound links.                                                                                                                                | 580 pages, no failure outside 3.1.2.                    |
| M2 Keyboard  | Press Tab from the top to the end of 18 pages, one or more per template. At each stop check the ring, the order, that it is not covered, and that the page has not changed.                                                                   | Over 1200 stops, no failure.                            |
| M3 Contrast  | Compare the computed colour of all visible text with the background painted behind it, on 11 pages in four palettes.                                                                                                                          | 7276 text nodes, none below 4.5:1 (3:1 for large text). |
| M4 Layout    | Load the M2 pages at 320 × 256, 640 × 400 (200% zoom of 1280 × 800), portrait and landscape, then with the 1.4.12 spacing values. Look for sideways scrolling and clipped text.                                                               | No failure.                                             |
| M5 Behaviour | On 11 pages: press every letter, digit and common symbol; press buttons and release elsewhere; look for running animation, unnamed controls, vague links and position-only instructions; measure target spacing; enter a reversed date range. | No failure.                                             |
| M6 Hover     | List the style rules that reveal content on hover. Open that content, wait, move the pointer onto it, press Escape.                                                                                                                           | Navbar menus only; no failure after the fix.            |

## Criteria

### 1 Perceivable

| Criterion                                                  | Level | Status | Evidence or reason                                                                                                                                                                                                                              |
| ---------------------------------------------------------- | ----- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1.1 Non-text Content                                     | A     | Met    | M1: 5 images all have `alt`; every graphic is hidden from assistive technology or named, or sits in a named link. Charts carry a summary and a data table: `numbers.spec.ts`, `ecosystem.spec.ts`, `schema-explorer.spec.ts`.                   |
| 1.2.1 Audio-only and Video-only (Prerecorded)              | A     | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.2.2 Captions (Prerecorded)                               | A     | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.2.3 Audio Description or Media Alternative (Prerecorded) | A     | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.2.4 Captions (Live)                                      | AA    | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.2.5 Audio Description (Prerecorded)                      | AA    | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.3.1 Info and Relationships                               | A     | Met    | M1: one `h1` per page, every table has header cells. Schema tables have scoped headers and captions: `schema-explorer.spec.ts`. Two guides go from `h1` to `h3`; the hierarchy still reads correctly, so this is an advisory, not a failure.    |
| 1.3.2 Meaningful Sequence                                  | A     | Met    | M2: Tab order follows DOM order on every sampled page. M4: the reading order survives reflow to one column.                                                                                                                                     |
| 1.3.3 Sensory Characteristics                              | A     | Met    | M5: no instruction on the sampled pages relies on shape, colour or position alone.                                                                                                                                                              |
| 1.3.4 Orientation                                          | AA    | Met    | M4: portrait (390 × 844) and landscape (844 × 390) both show the full page.                                                                                                                                                                     |
| 1.3.5 Identify Input Purpose                               | AA    | N/A    | The only inputs that ship are the date filters on Updates and Ecosystem, which do not collect information about the user. **Reopen** with the survey form (A11Y-16).                                                                            |
| 1.4.1 Use of Color                                         | A     | Met    | Prose links are underlined: `guide-tabs.spec.ts`, `schema-explorer.spec.ts`. Selected cards carry a tick, the current section a bar, chart series a table. Schema links failed this and were fixed with this map.                               |
| 1.4.2 Audio Control                                        | A     | N/A    | The site has no audio or video: M1 found no media element on any page.                                                                                                                                                                          |
| 1.4.3 Contrast (Minimum)                                   | AA    | Met    | axe, plus M3 for the text axe leaves undecided. `landing.spec.ts` (Copy labels, built stylesheet), `control-boundaries.spec.ts`, `inventory.spec.ts` (button fills). Copy labels on query cards failed at 2.74:1 and were fixed with this map.  |
| 1.4.4 Resize Text                                          | AA    | Met    | `chrome.spec.ts` (200% zoom, content-loss check). M4 repeats it on the sampled pages.                                                                                                                                                           |
| 1.4.5 Images of Text                                       | AA    | Met    | M1: the only images are contributor avatars; the wordmark and all diagrams use real text.                                                                                                                                                       |
| 1.4.10 Reflow                                              | AA    | Met    | M4: no page scrolls sideways at 320 CSS px. Wide tables, code and diagrams, which are exempt, scroll in their own containers and take keyboard focus. `layout.spec.ts`, `landing.spec.ts`, `faq.spec.ts`, `updates.spec.ts`.                    |
| 1.4.11 Non-text Contrast                                   | AA    | Met    | `control-boundaries.spec.ts` (control edges at 3:1), `ecosystem.spec.ts` (chart marks), `inventory.spec.ts` (buttons), each in four palettes.                                                                                                   |
| 1.4.12 Text Spacing                                        | AA    | Met    | `chrome.spec.ts` (text spacing overrides, content-loss check). M4 repeats it on the sampled pages.                                                                                                                                              |
| 1.4.13 Content on Hover or Focus                           | AA    | Met    | M6: the navbar menus are the only hover-opened content; `switchers.spec.ts` checks that they are dismissible and hoverable, M6 that they persist. Escape did not close them before this map; fixed with it. Native `title` tooltips are exempt. |

### 2 Operable

| Criterion                              | Level | Status | Evidence or reason                                                                                                                                                                                          |
| -------------------------------------- | ----- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1.1 Keyboard                         | A     | Met    | M2 and `chrome.spec.ts`: Tab reaches every stop. Composite widgets: `guide-tabs.spec.ts`, `updates.spec.ts`, `commit-activity.spec.ts`, `switchers.spec.ts`, `chrome.spec.ts` (mobile menu).                |
| 2.1.2 No Keyboard Trap                 | A     | Met    | M2: Tab runs through and leaves every sampled page.                                                                                                                                                         |
| 2.1.4 Character Key Shortcuts          | A     | N/A    | M5: no single-character shortcut exists. **Reopen** if search adds one; ⌘K uses a modifier and is outside this criterion.                                                                                   |
| 2.2.1 Timing Adjustable                | A     | N/A    | No time limit applies to any task. Redirects for retired routes fire at zero delay: `retirement.spec.ts`. **Reopen** with wallet submission, where a signing request can expire.                            |
| 2.2.2 Pause, Stop, Hide                | A     | N/A    | M5: nothing moves, blinks, scrolls or auto-updates on the sampled pages.                                                                                                                                    |
| 2.3.1 Three Flashes or Below Threshold | A     | N/A    | M5: no video and no running animation on the sampled pages, so nothing flashes.                                                                                                                             |
| 2.4.1 Bypass Blocks                    | A     | Met    | `chrome.spec.ts` (skip link is the first stop, works without JavaScript, landmarks have distinct names), `faq.spec.ts`, `updates.spec.ts`, `numbers.spec.ts`.                                               |
| 2.4.2 Page Titled                      | A     | Met    | M1: every page has a title naming its topic. Advisory: the home page and the introduction share the title “Cardano DB Sync”, and three schema tables share a title with their address-table variant.        |
| 2.4.3 Focus Order                      | A     | Met    | M2: Tab order follows DOM order. `layout.spec.ts` (the drawer takes and returns focus), `switchers.spec.ts` (Escape returns focus from a hover-opened menu to its trigger).                                 |
| 2.4.4 Link Purpose (In Context)        | A     | Met    | M1 and M5: links make sense from their text or their context. Advisory: thirteen FAQ links read “Read the guide” and rely on the question above them.                                                       |
| 2.4.5 Multiple Ways                    | AA    | Met    | M1: at least two other pages link to every page; the navbar, footer, guide index and schema index are the separate routes. Site search is not live and is not counted.                                      |
| 2.4.6 Headings and Labels              | AA    | Met    | M1: no empty headings. M5: headings and field labels describe their content.                                                                                                                                |
| 2.4.7 Focus Visible                    | AA    | Met    | `inventory.spec.ts` and `chrome.spec.ts` (every stop shows the ring), `check-css-gates.test.ts` (outlines cannot be removed). M2 repeats it.                                                                |
| 2.4.11 Focus Not Obscured (Minimum)    | AA    | Met    | `chrome.spec.ts` (hit-tests each focused control against the pinned navbar). M2 repeats it.                                                                                                                 |
| 2.5.1 Pointer Gestures                 | A     | N/A    | No multipoint or path-based gesture exists.                                                                                                                                                                 |
| 2.5.2 Pointer Cancellation             | A     | Met    | M5: pressing a button and releasing elsewhere activates nothing.                                                                                                                                            |
| 2.5.3 Label in Name                    | A     | Met    | M1: every `aria-label` on a control with visible text contains that text; `#` heading anchors have no visible word. `chrome.spec.ts` checks the navbar controls.                                            |
| 2.5.4 Motion Actuation                 | A     | N/A    | Nothing responds to device motion.                                                                                                                                                                          |
| 2.5.7 Dragging Movements               | AA    | N/A    | Nothing is draggable. **Reopen** with the survey pain-point ranking (A11Y-7).                                                                                                                               |
| 2.5.8 Target Size (Minimum)            | AA    | Met    | `layout.spec.ts`, `landing.spec.ts`, `faq.spec.ts`, `inventory.spec.ts` (44 px controls). Column links in the schema tables are 17 px high and pass on spacing: M5 found no overlap of their 24 px circles. |

### 3 Understandable

| Criterion                                       | Level | Status      | Evidence or reason                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ----- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1.1 Language of Page                          | A     | Met         | M1: `lang` and `dir` are correct on every page in all five locales. `profiles.test.ts`.                                                                                                                                                                                                                    |
| 3.1.2 Language of Parts                         | AA    | **Not met** | Marked correctly: identifiers and untranslated page content (`profiles.test.ts`, `i18n.test.ts`). **Gap:** in the Japanese, Spanish, German and Vietnamese builds, navbar, footer, sidebar and control text that has no translation yet appears in English without `lang="en"`. See [Open gap](#open-gap). |
| 3.2.1 On Focus                                  | A     | Met         | M2: focusing a control never changes the page.                                                                                                                                                                                                                                                             |
| 3.2.2 On Input                                  | A     | Met         | `switchers.spec.ts`, `updates.spec.ts`: choosing a palette or a filter updates the page in place. The language menu is a list of links.                                                                                                                                                                    |
| 3.2.3 Consistent Navigation                     | AA    | Met         | M1: within each locale, the navbar and footer list the same links in the same order on every page.                                                                                                                                                                                                         |
| 3.2.4 Consistent Identification                 | AA    | Met         | Repeated controls come from one component each: `inventory.spec.ts`. M1 found the same names for navbar and footer links throughout.                                                                                                                                                                       |
| 3.2.6 Consistent Help                           | A     | Met         | M1: GitHub, Issues and Discord links sit in the footer of every page, in the same order.                                                                                                                                                                                                                   |
| 3.3.1 Error Identification                      | A     | Met         | The date filters are the only inputs. `updates.spec.ts` and `commit-activity.spec.ts`: a reversed range is named in text and tied to its fields. **Recheck** with the survey form (A11Y-11).                                                                                                               |
| 3.3.2 Labels or Instructions                    | A     | Met         | The date fields have visible labels and state that dates are inclusive and in UTC: `updates.spec.ts`. **Recheck** with the survey form (A11Y-8).                                                                                                                                                           |
| 3.3.3 Error Suggestion                          | AA    | Met         | The date error says how to correct it: “The To date must be on or after the From date.” `updates.spec.ts`.                                                                                                                                                                                                 |
| 3.3.4 Error Prevention (Legal, Financial, Data) | AA    | N/A         | Nothing on the site can be submitted. **Reopen** with survey submission, which costs a fee and cannot be undone (A11Y-20).                                                                                                                                                                                 |
| 3.3.7 Redundant Entry                           | A     | N/A         | No multi-step process ships. **Reopen** with the survey form and config wizard (A11Y-22).                                                                                                                                                                                                                  |
| 3.3.8 Accessible Authentication (Minimum)       | AA    | N/A         | Nothing requires signing in. **Reopen** with wallet connection (A11Y-23).                                                                                                                                                                                                                                  |

### 4 Robust

| Criterion               | Level | Status | Evidence or reason                                                                                                                                                                                                                                                                                         |
| ----------------------- | ----- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1.2 Name, Role, Value | A     | Met    | axe, and M5: every control has a name. Advisory: a navbar menu opened by hover still reports `aria-expanded="false"`; opened from the keyboard it reports correctly. `switchers.spec.ts` (palette state), `inventory.spec.ts` (native choice controls), `guide-tabs.spec.ts` and `updates.spec.ts` (tabs). |
| 4.1.3 Status Messages   | AA    | Met    | `updates.spec.ts` and `commit-activity.spec.ts` (result counts and errors), `inventory.spec.ts` (Copy confirmation). M5 confirmed the live regions on Updates.                                                                                                                                             |

## Open gap

**3.1.2 Language of Parts.** On 11 sampled pages, each of the four translated locales shows 61 to 64
distinct interface strings in English without `lang="en"`, product names excluded. A screen reader
reads them with the wrong pronunciation. Page content already handles this: it is marked English until
its translation is complete. The navbar, footer, sidebar and shared controls need the same rule. It
closes when an untranslated string in any of them carries `lang="en"`.

## Keeping it current

Update a row when a change adds a page type, an input, media, motion or a hover-opened element, or
when a test named here is renamed or removed. Repeat M1 to M6 before each launch review and update
the date, the commit and the results.
