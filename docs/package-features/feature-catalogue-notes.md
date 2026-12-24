## Agreed decisions (24 December 2026)

1. On Growth, attendance-based badges work from online (Zoom or Teams) attendance only. Marking in-person attendance stays with Check-In and Badge Printing.
2. Recognition awards (`/AwardManagement` and the About Me awards) belong to Membership Badges (Growth), not Awards and judging.
3. Events Messaging keeps its current role permission; Stage 3 checks the Mobile Conference App package for it.
4. Project boards inside a member group need both Member Groups and Forum and Project Boards.
5. Event-linked groups in the conference app work with the Mobile Conference App alone.
6. A website widget for a feature that is off is hidden from visitors, with a locked notice for editors.
7. Outlook email integration is included in every level.

## Still to confirm

Which member and conference app screens are released and can be advertised? The delegate app's code is not in this project, so this cannot be checked here.

## The three pages previously marked "?"

- `/guest-approval/:token`: **always included, Users.** An emailed Approve or Deny link sent to members holding the organisation's configured guest-alert roles.
- `/Bookings`: **Standard Events, Users.** A member's own ticket bookings, cancellations and transfers.
- `/BriefDetail`: **Publications and external writers, Both.** Staff manage and review a brief; the assigned writer uploads drafts.

## How this was checked

- Screens and permissions were matched against the application's code, not opened one by one in a signed-in browser.
- Every page's Staff / Users / Both label in the PDF was also checked against the code. One was wrong (`/admin/login` is Staff) and is corrected. A few, including the Project Boards screens, could not be proven from code and keep their label.
- The member and conference app areas come from server code and handover notes. A working server endpoint does not show that an app screen has been released.
- The automated check covers web screens, permissions, scheduled jobs, webhooks and mobile areas. It does not cover individual server requests (that is Stage 3), or permissions an administrator adds by hand in Role Access Config Management.
