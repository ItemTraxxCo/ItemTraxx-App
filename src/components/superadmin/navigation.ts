export const groups = [
  {
    label: "Platform",
    items: [
      ["home", "Overview", "home"],
      ["review", "Review inbox", "inbox"],
      ["control", "Control center", "status"],
    ],
  },
  {
    label: "Accounts",
    items: [
      ["workspaces", "Workspaces", "team"],
      ["individual-accounts", "Individual accounts", "user"],
      ["admins", "Workspace admins", "people"],
      ["tenant-accounts", "Tenant accounts", "box"],
      ["super-admins", "Super admins", "shield"],
    ],
  },
  {
    label: "Inventory",
    items: [
      ["items", "Items", "box"],
      ["borrowers", "Borrowers", "people"],
      ["logs", "Item logs", "log"],
    ],
  },
  {
    label: "Operations",
    items: [
      ["broadcasts", "Broadcasts", "news"],
      ["support-requests", "Support requests", "chat"],
      ["sales-leads", "Sales leads", "sales"],
      ["customers", "Customers", "card"],
      ["ops", "Internal Ops", "tools"],
      ["settings", "Settings", "settings"],
    ],
  },
];
export const links = groups.flatMap((group) => group.items);
export const pathFor = (key: string) => "/super-admin" + (key === "home" ? "" : "/" + key);
export const shortcuts = [
  ["workspaces", "New workspace", "plus"],
  ["individual-accounts", "Individual accounts", "user"],
  ["broadcasts", "New broadcast", "news"],
  ["logs", "View logs", "log"],
  ["support-requests", "Support requests", "chat"],
  ["admins", "New admin", "people"],
  ["control", "Control center", "status"],
].map(([key, label, icon]) => ({
  key,
  label,
  icon,
  to: pathFor(key) + (label.startsWith("New ") ? "?create=1" : ""),
}));
