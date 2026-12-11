// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually

// Values that more than one module changes. ES module imports are read-only,
// so these live on one shared object instead of in separate `let`s.
export const appState = {
  // Every book on the shelf, kept live from the database.
  books: [],
  // The open tab on My page.
  myTab: "notifications",
  // When this member last looked at their notifications (to mark new ones).
  notifSeenBefore: 0,
  // The action to continue once the member logs in (see requireLogin).
  afterLogin: null,
  // True once the saved login has been checked on page load.
  memberChecked: false,
  // The request whose "Cancel this request?" question is showing on My page.
  confirmCancelId: "",
  expandedRequestIds: new Set(),
  collapsedBookIds: new Set(),
  openChatId: "", // My page → Messages: the chat that is open ("" = the list)
  chatArchivedOpen: false // My page → Messages: the Archived group is open
};
