# Demo script: Schedule Oracle

Wednesday Nov 18, 8:30 AM Central. About 25 minutes.
Attendees: Ted, Carl, Carson, Blake (Paradigm). Conor and Lance.
Lance drives. Conor opens and closes.

## Before the call (8:00 to 8:25 AM)
- [ ] `npm run reset && npm start`. Open http://localhost:3000 in a clean browser window at 1280x720.
- [ ] Check the voice badge. Live if `XAI_API_KEY` works, else scripted. Decide now. Scripted is fine.
- [ ] Press `?` and check the jump menu opens. Close it.
- [ ] Sound on. Test one spoken line.
- [ ] Close `data/demo.xlsx` in Excel.
- [ ] Backup video and screenshots open in another window.
- [ ] Share only the browser window.

## Presenter menu (press `?`)
| Button | Lands on |
|---|---|
| Reset | Start state, Hub, empty queue |
| After cancel | Hub, Friday 9:00 AM slot selected, ranked list showing |
| After approval | Hub, outreach log done, slot Filled |
| After preference | Preferences, 15 minute rule saved, before and after showing |
| After feedback | Preferences, "No bone grafts on Fridays" saved |

Rule of thumb: if anything takes more than 5 seconds, use the jump menu and keep talking.

## Run

### 0. Open (Conor, 0:00 to 2:00)
- **Say:** "You told us the goal is more patients and better days without adding headcount, and that new de novo schedulers need help. Carl said the backfill queue is the most valuable piece. This is what Schedule Oracle could look like, built in Cursor, on realistic mock data. Nothing is connected to CareStack or VoiceStack."
- **Screen:** Hub, empty queue, KPI strip visible.

### 1. Morning view (2:00 to 4:00)
- **Click:** Schedule. Pick Fri Nov 20, day view.
- **Say:** "Dr. Ballenger's Friday. One column per doctor per room, like Carl showed us. Surgery mornings, consults afternoons, a daily emergency block. These are the same tables Carl's team already has."
- **Click:** practice switcher to Omaha, then back.
- **Fallback:** if the grid is slow, skip to step 2.

### 2. Key scenario: patient cancels (4:00 to 9:00)
- **Click:** Hub, then "Simulate inbound call". Call panel slides in.
- **Click:** Next line as needed (or let it run in live mode).
- **Say over the call:** "The scheduling agent picks up. Megan can't make Friday. It finds her appointment, cancels it, and offers three Tuesday and Thursday mornings because that's what she prefers."
- **Point at:** "What the agent understood" and the action timeline. "The coordinator sees every step live."
- **Click:** hover Take over. "One click and a coordinator takes the call. The agent does the clicking. People stay in charge."
- **Result:** Megan booked Tue Nov 24, 8:00 AM. Toast: "Friday 9:00 AM opened." The slot is selected.
- **Fallback:** live voice fails, it drops to scripted on its own. If the panel hangs, press `?` then After cancel.

### 3. Backfill (9:00 to 13:00)
- **Screen:** queue on the left, ranked list in the center.
- **Say:** "Every name has a reason. Jordan wants Friday mornings and accepted an implant 41 days ago. Linda: we promised her a callback."
- **Click:** expand Excluded. "Thomas has a bone graft. That's not something you drop on a surgeon on short notice, so the rule skips it. Rachel is checking custody weekends with her ex, so the ball's in her court. We don't bug her. Dev was called three days ago."
- **Point at:** Samuel's chain preview. "If Samuel moves up, his December slot opens and goes right back into the queue."
- **Click:** the tier toggle, then back. **Ask Carl:** "Unscheduled patients first, or move-ups first?"

### 4. Approval gate and outreach (13:00 to 17:00)
- **Click:** check Jordan, Linda, Marcus. Approver: Coordinator lead. Click Approve.
- **Say:** "Nothing goes out until someone clicks approve."
- **Watch:** Jordan declines and stays on the list. Linda says yes. The slot fills and flashes. The KPI strip ticks up.
- **Say:** "That's a filled implant slot that would have stayed empty, and a coordinator didn't have to dial anyone."
- **Fallback:** `?` then After approval.

### 5. In-room booking (17:00 to 18:30)
- **Click:** Slot Finder, turn on In-room mode, pick "Extraction with immediate implant, 30 min, local".
- **Say (to Blake):** "Your consult-room case. Three good times right after you present the plan."

### 6. Secondary scenario: provider preference (18:30 to 22:00)
- **Click:** Preferences. Mic or type: "Moving forward I need 15 minutes between my extractions."
- **Click:** Save on the confirm card. Point at the new row in the reference table.
- **Point at:** before and after. "Thursday 8:30 became 8:45. The scheduler changed the moment the rule was saved."
- **Type:** "What are my preferences on Tuesday?"
- **Type:** "The tool put a bone graft on a Friday. I don't want that." Save. "Feedback turns into a rule, not a hallway conversation."
- **Optional:** Import. "Here's the old cheat sheet, line by line, turned into rules."
- **Fallback:** `?` then After preference or After feedback.

### 7. Insights (22:00 to 23:30)
- **Click:** Insights. Point at fill rate, production recovered, coordinator hours saved.
- **Click:** one suggestion. "Move local extractions to Tuesday late morning and free a sedation block. This is the 'move your local surgeries here' idea."
- **Say:** "New schedulers get the same picks as your best veterans."

### 8. Close (Conor, 23:30 to 25:00)
- **Say:** "Every panel maps to data you already have: the Azure SQL tables, the preference Excel, the templates, VoiceStack scores. Carl, bring your prototype and let's combine them. Your team can build this in Cursor during the trial."
- **Next steps:** enterprise trial, Cursor 101 on Fri Nov 21.

## If everything breaks
1. Jump menu.
2. Backup video (4 to 6 minutes, full flow).
3. Screenshots, one per step.

## Words to use and avoid
- Say "scheduling coordinators", "the scheduling agent", "coordinators stay in charge".
- Don't say "call center" or "replace". No root canals.
