## For your decision

1. **Growth organisations and in-person attendance.** Marking someone as attended, by QR code or by hand, is only on the check-in screens (Pro). So on Growth, attendance-based badges work for online (Zoom or Teams) events only; registration-based badges work for all. Accept this, or move simple attendance marking to a lower level?
2. **Award Management.** The `/AwardManagement` screen gives recognition awards to members, which is close to Membership Badges (Growth). The agreed list puts it under Awards and judging (Pro). It is kept there for now.
3. **Events Messaging.** It shares its permission with Event Check-In. Proposed: Stage 3 checks the Mobile Conference App package for messaging, leaving role permissions as they are.
4. **Project boards inside a member group.** Proposed: need both Member Groups and Forum and Project Boards.
5. **Event-linked groups in the conference app.** Proposed: work with the Mobile Conference App alone.
6. **Widgets for a feature that is off.** Proposed: hidden from visitors, locked notice for editors.
7. **Outlook email integration** on About Me is treated as always included.
8. **Member app release status.** Which member and conference app screens are released and can be advertised? The delegate app's code is not in this project, so this cannot be checked here.

## The three pages previously marked "?"

- `/guest-approval/:token`: **always included, Users.** An emailed Approve or Deny link sent to members holding the organisation's configured guest-alert roles.
- `/Bookings`: **Standard Events, Users.** A member's own ticket bookings, cancellations and transfers.
- `/BriefDetail`: **Publications and external writers, Both.** Staff manage and review a brief; the assigned writer uploads drafts.

## How this was checked

- Screens and permissions were matched against the application's code, not opened one by one in a signed-in browser.
- Every page's Staff / Users / Both label in the PDF was also checked against the code. One was wrong (`/admin/login` is Staff) and is corrected. A few, including the Project Boards screens, could not be proven from code and keep their label.
- The member and conference app areas come from server code and handover notes. A working server endpoint does not show that an app screen has been released.
- The automated check covers web screens, permissions, scheduled jobs, webhooks and mobile areas. It does not cover individual server requests (that is Stage 3), or permissions an administrator adds by hand in Role Access Config Management.
