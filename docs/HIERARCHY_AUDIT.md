# Forte visual hierarchy audit

Nov 29, 2026. Every page, every role, desktop (1440×900) and phone (390×844).

**Sources.** The full E2E suite was run with screenshots and traces on (19 of 19 journeys pass), plus a
sweep of every route as Admin (Isabel), Payroll Manager (Ana), hourly and salaried employees (Devon,
Marisol), an employee mid-onboarding (Rosa) and a former employee (Jun), in the `demo` and `demo_paid`
scenes. That gave 136 full-page screenshots and 221 frames from the traces. The ones cited here are in
[`docs/audit/hierarchy/`](audit/hierarchy/). Ignore the orange "1 Insight" bubble in the shots. It's
the Next.js dev overlay.

**Constraint.** D28 keeps the design grayscale, with `--alert` as the only accent. Every fix below uses
size, weight, muted ink, spacing and position. None of them adds a color.

**Laws cited** ([lawsofux.com](https://lawsofux.com)): Von Restorff (the one different thing gets
noticed), Similarity (things that look alike are read as the same kind of thing), Proximity (near means
related), Common Region (a box means a group), Jakob's (people expect your UI to work like the ones they
already know), Fitts's (big, close targets are faster), Hick's (more choices means slower decisions),
Miller's / Chunking (group what belongs together), Serial Position (first and last get remembered),
Selective Attention, Cognitive Load, Occam's Razor (drop what doesn't earn its place), Goal-Gradient
(show the finish line), Mental Model (use the user's words, not the system's).

---

## The short version: why you "don't know what you're looking at"

Every page has five problems in common, and they come from six shared components. Fix those
components and most of the noise goes away on every page at once.

1. **Too many labels.** There are 60 eyebrow labels (the small, spaced-out uppercase text) sitting on
   top of things that already say what they are. HOME sits above "Payroll for December 4". TIMESHEETS
   sits above the timesheets tile. NOTE sits above "Approved". PAID sits above "Payroll is paid". Each
   one adds a third text style to a block and makes the eye stop twice.
   *Occam's Razor, Cognitive Load.*
2. **Too many black rules.** A 2px ink rule sits under section headings, table headers and totals,
   in 26 places. After the primary button, these rules are the darkest thing on the page, so "Recent
   activity" outranks the payroll itself. *Von Restorff, Selective Attention.*
3. **Statuses look like buttons.** Draft / Submitted / Approved / Paid, "Needs approval" and "Active"
   use the same filled black pill as the primary button and the same outlined pill as the secondary
   buttons. On Timesheets, a black "Needs approval" pill sits right next to a black "Approve" button.
   *Similarity, Jakob's.*
4. **Normal things are loud and exceptions are quiet.** "Active" is a solid black pill seven times on
   the Team page. "Invited", the row that actually needs attention, gets the quieter outline. "Ready"
   and a three-line list of what's missing have the same weight. *Von Restorff, inverted.*
5. **Facts are buried in sentences.** The thing you need (pay date, deadline, take-home) is inside a
   sentence set in 20px lead text, which competes with the H1. The employee phone home already gets
   this right with "**80.0 hours** so far": the value is bold and the rest is muted. Every page should
   do that. *Selective Attention, Serial Position.*

---

## System-wide fixes (one change each, fixes every page)

| # | Problem | Law | Fix | Where |
|---|---|---|---|---|
| G1 | Eyebrow labels on page headers repeat the nav (HOME, PAYROLL, EMPLOYEES, TIMESHEETS, CORRECTIONS, ACCOUNT, PAYSTUBS…), and eyebrows on cards repeat the card's own content (NET PAY TO YOUR TEAM, WHERE THIS RUN IS, TAX FORMS, PROGRESS, TAKEN OUT). | Occam's Razor, Cognitive Load | Remove the `eyebrow` prop from page headers. The nav already shows where you are. On nested pages, use a back link ("← Payroll") like the phone paystub does. On cards, let the first line of content be the title. Keep "Step 2 of 4" only where no progress bar is already showing it. | `components/ui/feedback.tsx` `PageHeader`, `components/ui/index.tsx` `Card`, plus 27 feature files (`grep -rn eyebrow web/src`) |
| G2 | Banners lead with a word label: NOTE, HEADS UP, PROBLEM, PREVIEW. "NOTE" sits above a status that says "Approved". | Occam's Razor | Replace the word with an icon plus `sr-only` text. That still keeps meaning out of color alone, which the A11Y rule requires. | `feedback.tsx` `Banner` |
| G3 | 2px ink rules under every section heading and table header. | Von Restorff, Common Region | No rule under headings. Table headers get a 1px `line-soft`. Keep one 2px rule, and only above a money total ("Total", "You take home", "Total cash needed"). | `feedback.tsx` `Table`, `dashboard-view`, `run-page`, `approve-panel`, `timesheet-table`, `member-table`, `audit-tab`, `record`, `employee-home`, `paystub-*`, `account-page`, `new-correction` |
| G4 | `StatusPill` is a bordered pill (filled when current). It reads as a button. | Similarity, Jakob's | Statuses become text, not shapes: current state in bold ink, the others muted, with a small dot or check in front. Buttons are the only pills. | `components/ui/index.tsx` `StatusPill`, `run-tracker.tsx`, `timesheet-table`, `member-table`, `history-view` |
| G5 | The run tracker (Draft → Submitted → Approved → Paid) appears on every run page and on Home, but nobody outside the codebase knows these four words. | Mental Model | Swap the tracker for one sentence about what happens next: "Draft. Submit it so Isabel can approve it." / "Waiting for Isabel to approve." / "Paid Dec 4." If the four steps stay, render them as a muted text line with the current one bold (G4). | `run-tracker.tsx` |
| G6 | Exceptions are quiet and normal is loud: Active, Ready, Paid, Approved all get the strongest styling. | Von Restorff | Normal states go `ink-muted` with no shape. Anything that needs action (Invited, missing info, Needs approval, late) goes full ink and bold. Use `--alert` only for D28 urgency. | Team, Employees, Timesheets, Payroll, History tables |
| G7 | Page leads are 20px sentences that bury the fact and compete with the H1. | Selective Attention, Serial Position | Leads go to 16px `ink-muted`, with the one fact in `<strong class="text-ink">`. Example: "Your team is paid **Friday, Dec 4**." | `PageHeader` `lead` + call sites |
| G8 | The same text appears two or three times on a page (History: the lead is copied word for word as the H2 description. Paid run: "mistakes are fixed with a correction run" appears 3 times. Setup: "You can change any of this later" twice). | Occam's Razor | Say it once, in the place where it's acted on. | per page, below |
| G9 | Jargon: "run", "correction run", "Off-cycle (no pay period)", "Run type: Regular", "Create run". | Mental Model, Jakob's | Users think "the Dec 4 payroll". Use "Start Dec 4 payroll", "Payroll" (nav), "Correction for Tomas, Nov 20 paycheck", "Paid outside the schedule". UI copy only. `run` stays as the code term. | `run-page`, `run-list`, `dashboard-view`, `correction-*`, nav |
| G10 | Four card styles on one page: dark gradient, white raised with shadow, gray filled, white outlined. They don't map to any meaning. | Similarity, Common Region | Keep two: gray `muted` for groups, and white `raised` for the single thing to act on. The dark gradient is only for D28 "Approve today" / at-risk. | `Card`, `countdown.tsx`, `record.tsx`, `setup` |
| G11 | People appear as emails: "isabel@larkspur.example signed in", "approved by isabel@…", "Set by isabel@…", "No name yet (you)". The audit log also says "approved a timesheet **for someone**". | Mental Model | Give the seed Admin a display name, fall back to the email's first part ("Isabel"), and name the employee in timesheet audit lines. | seed `PEOPLE`, `audit` summaries, `history`, `dashboard-view` |
| G12 | Admin and Payroll Manager navs use different words for the same pages ("Payroll" vs "Payroll runs", "History and audit" vs "Audit log"), in a different order. Admin has no Corrections link but can open `/corrections` (no nav item highlights). The PM's home is `/payroll`, but it's third in their nav. | Jakob's, Serial Position | One vocabulary and one order, filtered by role. Add Corrections for Admin. Put the PM's home first. | `components/shell/staff-nav.ts` |
| G13 | The left edge of the content moves between pages (312 / 344 / 364px), and section widths differ: the Company cost block is 576px wide under a full-width table, and the record page's label/value rows run 960px wide. | Aesthetic-Usability, Proximity | One content column (`max-w` + same padding) for every staff page. | page wrappers |
| G14 | On the staff phone layout, about 190px of chrome (logo, company, nav, email, role, Sign out, sandbox note) comes before the H1. The nav scrolls sideways with Team / History / Company setup hidden off the right edge, with no hint they're there. | Serial Position, Fitts's | Fold the account details and Sign out into one menu button. Show an overflow cue on the nav (a fade, or a "More" item). | `staff-shell.tsx` |
| G15 | Sign out is a bordered pill, the second-heaviest control on every staff page, for an action you use once a day. | Von Restorff | Make it a text link. | `staff-shell.tsx` |
| G16 | Phone tables scroll inside themselves, and the columns that matter are off-screen with no hint: Approve / Reject, Status, Withheld, Take home, Fix a mistake. | Fitts's, Selective Attention | On phones, show rows as stacked cards: name, the key number, the action. At minimum, pin the action column. | `feedback.tsx` `Table`, `timesheet-table`, `member-table`, `audit-tab` |

---

## Page by page

### Admin home

![Admin home](audit/hierarchy/admin-home.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| H1 | The H1 "Payroll for December 4" is followed by a 20px lead, "Your team is paid on Friday, Dec 4. Create the run so it's ready to approve." The date appears twice, and the lead is almost as loud as the H1. | G7, Occam's Razor | H1: "Payroll for Friday, Dec 4". Lead (muted): "Approve by **Sun, Nov 29, 11:07 PM**". The deadline is the one fact you can act on. |
| H2 | The countdown tile is the heaviest object on the page, but it's not actionable. The action ("Create run") sits in a second card, behind 13px text ("Payroll for this period hasn't been started yet") that repeats the lead. | Von Restorff, Fitts's | Merge them into one card: deadline, one sentence, one primary button. The countdown sits inside it, next to the button. |
| H3 | When nothing is urgent (`demo_paid`, 16 days left), "16d 20h" is still the biggest type on the page. | Von Restorff, D28 | A D28 "neutral tile" should also be small: show it as text in the lead. The big countdown is for ≤24h only. ([shot](audit/hierarchy/admin-home-16-days.jpg)) |
| H4 | The real deadline, "Approve by Sun, Nov 29, 11:07 PM PT", is a 13px gray caption under the tile. | Selective Attention | Promote it to the lead (H1 fix above). |
| H5 | The three tiles are forced to equal height. "Net pay" is a 300px box holding "No total yet" (an empty state given the same weight as real data). | Common Region, Occam's Razor | Let tiles size to their content, and leave Net pay out until a run exists. |
| H6 | The Onboarding tile is a paragraph per person, each repeating "is left out. They still need personal info (SSN, date of birth, address), tax withholding (W-4 and DE 4) and direct deposit." | Chunking, Miller's | Replace it with one line: "**Rosa Delgado, Sam Whitfield** can't be paid yet." with the link. Each employee's record already lists what's missing. |
| H7 | **Recent activity: the heading has a 2px black rule** (you flagged this), and rows are 16px body text, the same size as the main content. | G3, Von Restorff | No rule. Heading at `text-base` bold. Rows 14px muted, with names in ink. |
| H8 | All five timestamps are identical ("Nov 29, 8:07 PM"), and the actors are an email in one row and a name in the next. "Approved a timesheet for someone." | G11 | Relative times ("2 min ago"), names, and say who the timesheet was for. |
| H9 | After submit, the "Where this run is" card shows the four-pill tracker plus "Submitted on…" plus the button. The status is said twice. | G4, G5 | One sentence, "Ana submitted it at 8:11 PM.", plus "Review and approve". ([shot](audit/hierarchy/admin-home-submitted.jpg)) |
| H10 | On the phone, 190px of chrome comes before the H1, the primary button sits at y≈700, and the nav hides four items off the right edge. | G14 | ([shot](audit/hierarchy/admin-home-phone.jpg)) |

### Payroll (list): Admin and Payroll Manager

![Payroll list](audit/hierarchy/payroll-list.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| P1 | The eyebrow PAYROLL sits over the H1 "Payroll runs", and the nav says "Payroll" (Admin) or "Payroll runs" (PM). | G1, G12 | H1 "Payroll". |
| P2 | The lead is a 3-step how-to at lead size. | G7 | Drop it, or make it one muted line. |
| P3 | A 2px rule sits above the period facts. NEXT PAY PERIOD / PAY DATE / APPROVE BY all have equal weight, even though the deadline is today. Home makes this a giant countdown; here it's plain metadata. Two pages show one fact two different ways. | G3, Jakob's (internal consistency) | Make "Approve by" the emphasized fact, styled the same way as on Home. |
| P4 | The button "Create payroll for Nov 16 to Nov 29, 2026" repeats the period printed 60px above it. | Occam's Razor | "Start payroll" (or "Start Dec 4 payroll"). |
| P5 | The H2 "All runs" heads a one-row table. "Paid" is plain text here but an outlined pill on History. Columns are "Take home / Company cost" here and "Gross pay / Net pay / Company cost" on History, for the same data. | Similarity, Mental Model | One status style (G4) and one column vocabulary across both pages. |

### Payroll run: draft (Payroll Manager)

![Draft run](audit/hierarchy/run-draft.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| R1 | **Draft / Submitted / Approved / Paid look like four buttons** (you flagged this: "if you don't know what that is"). | G4, G5 | Replace with a sentence about what happens next. |
| R2 | In "Before you submit", the blocker ("1 hourly timesheet isn't approved yet"), the FYIs (Rosa and Sam left out) and the good news ("6 people are ready") all use the same row style and icon weight. | Von Restorff | The blocker goes first, bold, with the fix link. FYIs collapse to one muted line. Drop the ✓ row. |
| R3 | Rosa and Sam each get a full sentence that repeats the same list of missing things. | Chunking | "Rosa Delgado and Sam Whitfield aren't in this payroll. They haven't finished onboarding." |
| R4 | "Submit for approval" sits below the preview table and the company cost section, so it's not visible at 1440×900. | Fitts's, Goal-Gradient | Put the primary action in the `PageHeader` `actions` slot (it already exists), next to the title. |
| R5 | Eyebrow PAYROLL RUNS, then a 2px rule, then PAY PERIOD / PAY DATE / RUN TYPE / APPROVE BY at equal weight. | G1, G3 | Drop "Run type" for Regular. Make the deadline the emphasized fact. |

### Payroll run: Admin approving

![Approve](audit/hierarchy/run-approve.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| A1 | "Approve payroll" is below the fold at 1440×900. It's the one thing the Admin came to do. | Fitts's, Goal-Gradient | Put it in the header, next to the total. |
| A2 | The side card (BEFORE YOU APPROVE / "Approved runs lock" / 4 sentences) is as prominent as the money. | Selective Attention | Cut it to one muted line under the button: "Approving sends the money. A locked payroll is fixed with a correction." |
| A3 | Tracker pills again. | G4 | — |

### Payroll run: paid

![Paid run](audit/hierarchy/run-paid.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| D1 | "Paid" appears five times: in the lead ("Paid."), the filled tracker pill, the card eyebrow PAID, the card heading "Payroll is paid", and the checklist row "Paid". | Occam's Razor | Keep one: the card, without the eyebrow. |
| D2 | "Mistakes are fixed with a correction run" appears 3 times (lead, card, under the table). | G8 | Once, next to "Fix a mistake". |
| D3 | The checklist shows "Payment sent, waiting for the bank" with a checkmark on a run that's already paid. | Mental Model | Don't show past steps once the run is paid, or write them in past tense. |
| D4 | Every employee name is bold, so the name column competes with the totals row. | Von Restorff | Names in regular weight. Only the total is bold. |
| D5 | The column header is "Mistake?", with three repeated underlined "Fix a mistake" links, and it's unclear why only the hourly rows have one. | Similarity, Occam's Razor | Blank header. Show the link muted, or only on row hover/focus. |
| D6 | The Company cost block is narrower than the table above it. "Total cash needed" is the wrong tense on a paid run. | G13 | Same width as the table. Use "Total cash used". |
| D7 | "Approved by isabel@larkspur.example". | G11 | — |
| D8 | On the phone, Withheld / Take home / Fix a mistake are off-screen, and the page scrolls sideways into blank space (see Bugs). | G16 | — |

### Timesheets

![Timesheets](audit/hierarchy/timesheets.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| T1 | **A black "Needs approval" pill sits next to a black "Approve" button. An outlined "Approved" pill sits next to an outlined "Reject" button.** The status and the action are indistinguishable. | Similarity, Jakob's | G4: statuses become text. Only Approve and Reject are pills. |
| T2 | Rosa (0.0 hours) is expanded by default into a 14-cell grid of dashes. The expanded day grids are the biggest blocks on the page. | Von Restorff, Occam's Razor | Collapse every row by default. Expand only rows that need approval and have hours. |
| T3 | "Reject" on rows that are already approved has the same weight as on pending rows. | Hick's | On approved rows, use a muted text link ("Reopen"). |
| T4 | The one thing to know, "2 of 4 timesheets still need approval", is small body text below a large pay-period select. | Serial Position | Make the count the lead. The period select becomes a small control in the header. |
| T5 | The "Total hours" row is 20px bold, but the period total isn't the decision this page is for. | Von Restorff | Regular weight. |
| T6 | The 3-sentence policy footnote. | Cognitive Load | One sentence, or move it into the reject dialog. |
| T7 | On the phone, the Status and Approve / Reject columns are off-screen, so **a PM can't approve on a phone without finding the hidden sideways scroll**, and the day grid shows only Mon–Wed. | G16, Fitts's | ([phone shot](audit/hierarchy/timesheets-phone.jpg)) |

The reject dialog is fine ([shot](audit/hierarchy/timesheets-reject-dialog.jpg)).

### Employees (roster)

![Employees](audit/hierarchy/employees.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| E1 | The eyebrow EMPLOYEES sits over the H1 "Your team", which is also the title of the table on Team and roles. | G1, Mental Model | H1 "Employees". |
| E2 | The label "Search by name" plus the placeholder "Start typing a name" says the same thing twice. | Occam's Razor | Make the label `sr-only` and keep the placeholder. |
| E3 | Every name is bold and underlined: 8 underlines stacked in one column. | Von Restorff | Bold names, underlined on hover only. The row is the link. |
| E4 | Under "Ready to be paid", the problem rows are just taller. "Ready" has the same ink as the missing list. "Status" (Invited/Active) and "Ready to be paid" overlap. | G6 | "Ready" muted. Missing items bold. Consider merging the two columns. |
| E5 | The full Add-an-employee form is always open. It's half of a 1700px page. | Hick's, Serial Position | Put an "Add employee" button in the header that opens the form or a dialog. |
| E6 | The "Former employees keep read-only access…" footnote floats between the table and the form. | Proximity | Drop it, or show it when the list is filtered to former employees. |

### Employee record

![Employee record](audit/hierarchy/employee-record.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| ER1 | Each label sits at the far left in 13px gray, and its value is right-aligned about 900px away. | Proximity | A two-column grid (label, value) about 640px wide, with values left-aligned. |
| ER2 | The "Ready to be paid" row is one long comma list with the same weight as everything else, even when it's the reason this person can't be paid. | G6 | Bold, and the first row when not ready. |
| ER3 | The Change pay form is always open, and right after it, End employment uses a different card style (gray filled, then white outlined). | G10, Hick's | "Change pay" becomes a button that reveals the form. End employment becomes a quiet text button at the bottom. |
| ER4 | "Show" for SSN and deposit are outlined pills, each with an 11px caption underneath. | Similarity | Text buttons. One caption for both. |

### End employment dialog

![End employment](audit/hierarchy/end-employment-dialog.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| X1 | The irreversible confirm button is the same black primary as every other confirm. "It can't be undone from here" is an 11px gray line far from the button. | Von Restorff | D28 allows `--alert`, and this is the case for it. Put "This can't be undone" right next to the button. |
| X2 | Two of the three radio options have the same helper text ("Final pay is due on their last day"), so the choice looks like it doesn't matter. | Similarity | Show helper text only where it differs ("within 72 hours"). |
| X3 | The HEADS UP eyebrow. | G2 | — |

### Team and roles

![Team](audit/hierarchy/team.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| TR1 | Three role-explanation cards take the first screen. Reference content sits above the task. | Serial Position, Hick's | Move them under the table, or behind a "What can each role do?" disclosure. |
| TR2 | The Invite form sits above the list of people. | Serial Position | List first. "Invite" button in the header. |
| TR3 | **"Active" is a filled black pill ×7. "Invited" is an outline.** The emphasis is inverted. | G6, Von Restorff | "Active" plain muted text. "Invited" bold. |
| TR4 | "Managed on their employee record." is repeated in 7 rows. | Occam's Razor | Leave the cell empty, and add one footnote. |
| TR5 | The Admin shows as "No name yet (you)". | G11 | — |
| TR6 | The H1 "Who can do what" doesn't match the nav ("Team and roles"). Two footnotes are stacked at the bottom. | Mental Model | H1 = nav label. One footnote. |
| TR7 | On the phone, the actions are off-screen and the page scrolls sideways (see Bugs). | G16 | — |

### History and audit (Admin) / Audit log (Payroll Manager)

![History](audit/hierarchy/history.jpg) ![Audit log](audit/hierarchy/audit-log-pm.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| HA1 | Four heading levels for one table: H1, then the tab, then an H2 with the same name as the tab ("Audit log" / "Audit log"), then a description that copies the page lead word for word. | Occam's Razor, G8 | H1 + tabs + table. No H2. |
| HA2 | "Paid" is an outlined pill here and plain text on Payroll. | G4 | — |
| HA3 | Every audit row says the actor three times: bold name, role underneath, and again in "Ana Lindqvist signed in." | Occam's Razor | The What column carries the sentence. Who is muted, or dropped when it's already in the sentence. |
| HA4 | "Show changes" appears on every row, including sign-ins, which have nothing to show. | Hick's | Only on rows that have a diff. |
| HA5 | The "Show changes to" filter label is bold and sits right-aligned above the table, making it heavier than the table title. | Von Restorff | A smaller, unlabeled select next to the tabs. |
| HA6 | The PM's nav says "Audit log", but the page title is "Every run, every change" and the default tab is "Payroll history". | G12 | — |

### Corrections

![Corrections empty](audit/hierarchy/corrections-empty.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| C1 | The empty state stacks four headings: CORRECTIONS (eyebrow), Corrections (H1), All corrections (H2), No corrections yet (H3). | Occam's Razor | H1 + one sentence + link. |
| C2 | Admin can reach this page but not from the nav. | G12 | — |
| C3 | The correction form: a "Reason" select with one option, an ENTER THE HOURS TO SEE THE PAY eyebrow, and a disabled gray button. | Hick's, G1 | Show the reason as text. Drop the eyebrow. ([shot](audit/hierarchy/correction-form.jpg)) |
| C4 | The correction draft is titled **"Payroll for November 30"**, so it reads like a regular payroll. Its real nature is in small metadata: "Off-cycle (no pay period)", "Run type: Correction". | Mental Model | Title it "Correction for Tomas Weber, Nov 20 paycheck". ([shot](audit/hierarchy/correction-run.jpg)) |

### Company setup (good overall, still a few things)

![Setup done](audit/hierarchy/company-setup-done.jpg)

What works: one step at a time, a visible progress rail, plain copy, the field help text. Keep that.

| # | Problem | Law | Fix |
|---|---|---|---|
| S1 | The rail says "4 of 4 done" with a full progress bar, while step 4 says "In progress". | Mental Model | Step 4 shows "Done" once there's a Payroll Manager. |
| S2 | Two "Finish setup" primaries on screen at once (rail and form), plus "Send invite" next to "Finish setup" as two competing next steps. | Hick's, Von Restorff | One "Finish setup", in the form. Send invite becomes secondary inside the invite row. |
| S3 | The "Invite a Payroll Manager" step lists all 9 people, employees included, so the list is longer than the task. | Occam's Razor | Show only Admins and PMs. |
| S4 | The rail is a raised white card with a shadow, and the form is flat gray, so the rail looks like the more important of the two. | G10 | Swap them: the form is what you act on. |
| S5 | "You can change any of this later" appears in both the lead and the rail footnote. PROGRESS and STEP 4 OF 4 eyebrows. | G8, G1 | — |
| S6 | Step labels wrap in the narrow rail ("Funding bank / account", "Invite a Payroll / Manager"). | Prägnanz | A wider rail or shorter labels ("Bank", "Payroll Manager"). ([step 2](audit/hierarchy/company-setup-step-2.jpg)) |

### Sign in

![Login](audit/hierarchy/login.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| L1 | The eyebrow SIGN IN sits over the H1 "Sign in to Forté." | G1 | — |
| L2 | The stray footer "Smoothest payroll experience" on the hero panel. | Occam's Razor | Remove it. |

---

## Employee app (phone)

### Home

![Employee home](audit/hierarchy/employee-home.jpg) ![After payday](audit/hierarchy/employee-home-after-paid.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EH1 | **The fact the employee came for, when they get paid, is an 11px eyebrow ("PAY ON FRIDAY, DEC 4"), and "Not ready yet" is the 32px headline.** | Serial Position, Selective Attention | Flip it: "Friday, Dec 4" big. "Your preview shows up once payroll is submitted" muted. |
| EH2 | The dark gradient hero is used for a "nothing to see yet" state, making the loudest object on the screen say nothing. | Von Restorff, D28 | Dark is for urgent. This state should be a gray card. |
| EH3 | The eyebrow "SUNDAY, NOV 29" (today's date) isn't useful. | Occam's Razor | Remove it. |
| EH4 | The hours card is the right pattern ("**80.0 hours** so far"). Its HOURS THIS PAY PERIOD eyebrow is redundant. | G1 | Keep the pattern, drop the eyebrow. |
| EH5 | The "Recent paystubs" heading has a 2px rule. | G3 | — |
| EH6 | **Bug:** once Dec 4 is paid (`demo_paid`), the hero still says "Pay on Friday, Dec 4 — Not ready yet" while the Dec 4 paystub is listed directly below. | — | The hero should move on to Dec 18. |

### Hours

![Hours](audit/hierarchy/employee-hours.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EHr1 | The status card is labeled NOTE, but its content is "Approved", followed by a quote block and then a 2px rule. | G2, G3 | "Approved by Ana" as one line with a check icon. The note sits under it, muted. |
| EHr2 | When no period is open: "Check back after your next one starts", without saying when (tomorrow, Nov 30). | Goal-Gradient | "Your next period starts Mon, Nov 30." |

### Paystubs list and paystub

![Paystubs](audit/hierarchy/employee-paystubs.jpg) ![Paystub](audit/hierarchy/employee-paystub.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EP1 | PAYSTUBS eyebrow + H1 "Your pay, explained." That's a tagline, not a title. The tab says "Paystubs". | G1, Mental Model | H1 "Paystubs". |
| EP2 | The W-2 card (eyebrow + H2 + "not available in this demo") has more weight than the paystub list it sits under. | Von Restorff | One muted line, or remove it. |
| EP3 | **The take-home amount, the reason the employee opened the paystub, is the last thing on a 1370px page.** The first thing they read is a 7-row 13px metadata block (employer address, employee ID, SSN ending…). | Serial Position, Pareto | Order: title, then "You take home **$1,470.98**" big, then the one-sentence summary, then "Where it went", then the metadata last (or behind "Show the standard paystub"). |
| EP4 | "Show the standard paystub" and "Download PDF" are equal-weight outline buttons. | Hick's | "Download PDF" as the button, the other as a link. |
| EP5 | The TAKEN OUT eyebrow inside the breakdown. | G1 | A plain subtotal row is enough. |

### Account

![Account](audit/hierarchy/employee-account.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EA1 | The H1 is "Direct deposit" (the first section's name), under an ACCOUNT eyebrow, so "Your details" and "Tax withholding" look subordinate to direct deposit. | Mental Model | H1 "Account", with three equal H2 sections. |
| EA2 | "Single or married filing separately · 0 CA allowances" is jargon shown as a value. | Mental Model | "Single, no allowances". |

### Onboarding

![Onboarding](audit/hierarchy/onboarding-step-1.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EO1 | **The H1 shows a thick black focus box** ("Hi Rosa. Let's get you set up."), from programmatic focus on the heading. It looks like a selected text field. | Prägnanz | `outline-none` on `tabIndex={-1}` headings. Focus still moves for screen readers. |
| EO2 | "STEP 1 OF 3" plus a 3-segment bar say the same thing. | Occam's Razor | Keep the bar. Make the text `sr-only`. |

### Former employee

![Former paystub](audit/hierarchy/former-paystub.jpg)

| # | Problem | Law | Fix |
|---|---|---|---|
| EF1 | The final paycheck shows a full "Where it went" table of zeros, with **"−$0.00"** on every deduction. | Occam's Razor | When nothing is owed, say so in one sentence and skip the table. Never render negative zero. |

---

## Bugs found during the sweep (not hierarchy)

| # | Bug | Evidence | Fix |
|---|---|---|---|
| B1 | **Phone pages scroll sideways into blank space**: Timesheets (785px wide), payroll run (708), Audit log (619), Team (592), Employees (510). The `sr-only` text inside tables is `position:absolute`, and its containing block is outside the `overflow-x-auto` wrapper, so it widens the document. Checked in Chromium: `scrollTo(600,0)` on /timesheets lands at scrollX 395. | [blank screen after a swipe](audit/hierarchy/timesheets-phone-swiped-sideways.jpg) | Add `relative` to the table scroll wrappers (`feedback.tsx:200`, `timesheet-table`, `member-table`, `audit-tab`). |
| B2 | The employee home says "Pay on Friday, Dec 4 — Not ready yet" after Dec 4 is already paid. | EH6 | Pick the next unpaid pay date. |
| B3 | Company setup shows "4 of 4 done" while step 4 says "In progress". | S1 | — |
| B4 | A visible focus box around the onboarding H1. | EO1 | — |
| B5 | Money renders "−$0.00". | EF1 | `formatCents` should drop the sign for 0. |
| B6 | Admin has no nav item for `/corrections`. | G12 | — |
| B7 | The audit summary "approved a timesheet for someone" doesn't say who. | G11 | — |

---

## Suggested order before the Dec 1 freeze

1. **Shared components, one PR** (`needs-human-review`, since `components/ui` is used by everyone):
   `PageHeader` (no eyebrow, muted lead), `Card` (no eyebrow, two tones), `StatusPill` / `RunStateTracker` (text, not pills), `Table` (1px header rule, `relative` wrapper), `Banner` (icon instead of a word). That fixes G1–G4, G7, G10 and B1 on every page.
2. **Bug one-liners:** B2, B3, B4, B5, B6.
3. **The demo path:** Admin home (H1–H7), the run page (R1–R4, A1–A2, D1–D5) and Timesheets (T1–T4). These are what the audience watches.
4. **Employee phone:** the paystub order (EP3) and the home hero (EH1–EH2).
5. Everything else.
