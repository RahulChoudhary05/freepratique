# Design

**Idea.** *Free pratique* is the permission a ship gets to enter port after a health check. It asks for it with a plain yellow signal flag. The four answers are four real flags from the International Code of Signals whose meaning already fits.

| Answer | Flag | Meaning at sea |
|---|---|---|
| NOW | P, blue with a white square | All aboard, about to sail |
| WAIT | L, yellow and black quarters | Stop |
| ROUTINE | Q, yellow | Healthy, requesting free pratique |
| UNSURE | K, yellow and blue halves | I wish to communicate with you |

**Mark.** The yellow flag drawn as a square Q. One corner is a separate white block: the new piece, kept apart so it can be inspected. Grid 48, bars 9, gap 3.

**Wordmark.** Beside the mark the name is lettering, not typed text (`src/components/Wordmark.astro`): lower case, "free" thin and "pratique" heavy, so that the two words can be told apart at 20px, and the foot of the q is a separate block, like the corner of the mark. It is one inline SVG path in `currentColor`, drawn from the outlines of Archivo (Omnibus-Type, SIL Open Font License 1.1) at width 122 and weights 460 and 800, so no font loads for it and nothing shifts. The large name that closes the footer is the same component: every letter whole, with room under the tails of p and q, in the strong line grey, and the block of the q in white as its one bright part. In prose the name stays "FreePratique", and the home link is still named "FreePratique home".

**Portrait.** On the About page the mark is drawn large and holds the author's photo: yellow square, one corner kept apart in white. The photo is greyscale so that the flag colour stays the only colour.

**Rules**
- Flag colours appear only as flags, the mark, the main button, links and data. Everything else is ink and grey.
- An answer is always a flag and a word, never colour alone.
- One signature moment: the flag is hoisted when an answer arrives. Other motion is small and does a job (see Motion). Reduced motion turns all of it off.
- Lines separate content, not boxes in boxes. Shadows only on things that float.
- Archivo (wide for headings) for text. JetBrains Mono only for code, paths and keys.
- Package text is untrusted: it is inserted as text, never as HTML.
- Every number on the site is measured, dated and shown with its limits.

**Page patterns.** All reading pages are built from the same few parts, in `src/styles/global.css` and `src/layouts/Page.astro`.
- *Masthead*: breadcrumb, a small label with the yellow block (`.kicker`), one h1, one lead sentence, and on the right one thing that sums the page up (the update being followed, the counts, the big finding).
- *Index* (`.with-rail`, `.rail`): a sticky list of the sections beside the text. On phones it turns into one scrolling strip under the top bar. One yellow marker shows the section being read.
- *Ledger* (`.ledger`): label on the left, matter on the right, a line between entries. Used for explanations and limits.
- *Figures* (`.fig`): large numbers with their unit underneath. Only measured numbers.
- *Bar table* (`.bars`): a real table whose middle column draws the number. The numbers stay readable without the drawing.
- *Code* (`Code.astro`): a caption and a copy button. Output of the command-line tool is pasted from a real run and has no copy button.
- *Read next*: every page ends with links to its neighbours, in words that say what is there.
- *Squares*: a filled red square marks a warning sign, an empty one a note or a limit. The same marks are used in results.

**How each page is laid out**
- How it works: one real update (`src/data/sentry.json`) followed through six numbered steps. Each step has the rule on the left and what happened to this update on the right. The order of decisions is drawn as one line with a stop per question; the path of the example is yellow.
- Rules: grouped by the answer a rule leads to, then by where the sign shows up. A filter and three chips work on rows that are already on the page.
- Research: the finding as one big figure, then three numbered measurements. Each has its bar table, what was measured, and its limits beside it.
- Docs: quick start first, then reference sections with tables, copyable commands and real output.

**Home hero.** One sheet on two columns that run through three rows: the headline with the lead beside it, the package field with its button, and one real check (`src/data/sentry.json`): the line of the old version and the line of the new one under the field, the answer with its flag under the button. Everything in the example is read from that file at build time; nothing is typed in by hand. It moves once, without JavaScript: the new line is laid under the old one, the changed word is marked, the flag goes up, after the four flags below have been hoisted. Under 70rem the sheet becomes one column. Screen readers get the example as one sentence.

**Navigation**
- Desktop and tablet (wider than 40rem): one detached surface that floats a little below the top edge, with one hairline. Nothing inside it has a border. Three groups on one line: mark and name left, the five links centred on the page, actions right. The links are plain words; the only filled shape among them is the marker of the page you are on, which glides to the link under the pointer or focus and back. On the home page it shows only on hover or focus. The actions are a search icon (Ctrl K is in its label and tooltip) and one yellow button, the only bright thing in the bar.
- Sizes: the surface is 3.5rem high with a 14px radius; every control is 2.5rem high and sits .5rem from the edge, so its radius is 6px (outer radius minus the gap).
- The yellow button opens a small panel that grows out of it, with one large package field and a link to check a package.json. Enter opens the checker. Escape or a click outside closes it, and focus goes back to the button. Without JavaScript, or on a modified click, the button is a plain link to `/check`. On `/check` it puts the focus in the form that is already there.
- The surface sits on a band in the page colour, as high as `--bar`. The band is solid, so no text shows above or beside the bar while the page scrolls. Scrolled: the surface gets a little smaller by transform, a shadow fades in, and a hairline closes the band. The band keeps its size, so nothing shifts, and sticky indexes and anchor targets start below it.
- Between 40rem and 56rem the links are in the menu and the bottom bar; the surface holds the name, search, the yellow button and the menu button.
- Phone (40rem and less): a flat top bar with the name, search and menu; a bottom bar with Check, How, Rules, Research and More. Every target is at least 44px, and the bars respect the safe areas. The menu is a modal sheet from the bottom: focus stays inside, Escape closes it, focus returns to the control that opened it. Without JavaScript, More jumps to the footer links.

**Motion.** The hoisted flag stays the one signature moment. Five small transitions do a job each. All use only transform, opacity or clip-path, last about 150 to 300 ms, can be interrupted, and are off under reduced motion.
1. *Marker glide*: one yellow marker per bar. It follows the pointer or focus in the main navigation and the section being read in an index; the leading edge moves first and the other edge catches up. Between pages it glides through a cross-document view transition (`nav-mark`, `tab-mark`). Browsers without that show no animation. Links are never delayed.
2. *Skeleton handoff*: the loading view of a check has the same blocks in the same places as a result. When the answer arrives, one pass of light crosses and the new parts fade in.
3. *Button to progress*: while a check runs, the Check button is the progress bar. It shows the four real steps the worker reports ("Step 2 of 4"), or a plain waiting state before the worker starts. Never a made-up percentage. Each step is also announced.
4. *Origin-aware windows*: the command palette, the phone menu and the check panel of the top bar grow out of the control that opened them. The suggestion list opens downwards out of its box.
5. *Hold to confirm*: removing several checks at once needs a hold of 0.7 seconds. Letting go early puts everything back. Space or Enter can be held the same way, and pressing twice works without holding. Undo is still offered afterwards.
- Not used: magnetic buttons, tilt, squash, expanding search, parallax, scroll-triggered reveals.

**Footer.** The statement, the four flags and the large name stay as they are. Each link column has a small label on a strong rule and links in the text colour. On hover or focus the small yellow block slides in and the words make room (transform only); on the page you are on it stays. A small arrow marks links that leave the site. The author is shown in the same frame as on the About page, about 104px wide (88px on phones), with name and role, and links to About. Version, licence and tracking are three short facts, each a link to the page that proves it.

**The checker (`/check`).** A work screen, not a reading page. It has a visible breadcrumb that matches its structured data.
- *Panel* (desktop): the three ways in (new check, package.json, all checks), the visitor's own answers counted by flag, and recent checks. On screens under 64rem it becomes one sticky strip of three tabs, and recent checks move into the start page.
- *Form*: package, from version, to version, one button. Problems are written under the field they belong to, with a red square. The button is the progress bar while a check runs.
- *First visit*: the two ways in side by side, then three real updates that run live when opened, then the four steps and the four answers. Nothing here is a sample result.
- *Result*: the answer first (flag, word, package and versions, why, what to do), then actions, then a row of numbers counted from this result, then a sticky strip that jumps to each part. Parts keep one order: check first, security problems, also changed, code changes, what the answer does not cover.
- *No answer, same version, known malware*: the same answer block, then numbered next steps in plain words. A failed check never looks like good news.
- *package.json*: the file on the left (paste, drop or choose), the list of what will be checked on the right. Nothing starts before the button is pressed. The run then shows "Checked 2 of 7" with a bar that is counted, not estimated.
- *All checks*: four tallies, action first (WAIT, NOW, UNSURE, ROUTINE); each one is also a filter. Then search, sort, the list, and a bar of actions for the chosen rows that stays in reach. Removing asks for a hold and offers Undo.
- *Version picker*: on devices with a mouse, the two version fields open their own list: a filter field, versions grouped by major version, marks for latest, pre-release and the version chosen on the other side, and a count. Arrows, Page Up and Down, Home, End, Enter and Escape work, and focus returns to the field. It opens above the field when there is no room below. The real select stays underneath and keeps the value; touch devices use it directly, because the system picker is better on a phone. No publish dates: the version list that is loaded does not carry them.
- *Offline*: one calm line at the top. Saved results still open.
- Phone: targets are at least 44px; the list drops its form so the answers come first; chips scroll sideways instead of wrapping.

**Scrollbars.** One style for the page and every inner scroll area: 12px wide, no arrow buttons, a rounded thumb set in 3px from the edge (`--thumb`, 4.4:1 on the page colour), lighter on hover, clear track. WebKit rules for Chrome, Edge and Safari; the standard properties only where those do not exist, because in Chrome they would switch the WebKit rules off. `scrollbar-gutter: stable` on the page keeps the layout still.
