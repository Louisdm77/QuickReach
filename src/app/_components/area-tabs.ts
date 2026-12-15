import type { Tab } from "./tab-nav";

/** The customer's tabs (also shown on the account page). */
export const CUSTOMER_TABS: Tab[] = [
  { href: "/shop", label: "Home", icon: "home" },
  { href: "/send", label: "Send", icon: "send" },
  { href: "/orders", label: "Orders", icon: "orders" },
  { href: "/account", label: "Account", icon: "account" },
];

/** An approved rider's tabs (also shown on the account page). */
export const RIDER_TABS: Tab[] = [
  { href: "/rider", label: "Jobs", exact: true, icon: "jobs" },
  { href: "/rider/history", label: "History", icon: "history" },
  { href: "/rider/earnings", label: "Earnings", icon: "wallet" },
  { href: "/rider/stats", label: "Stats", icon: "stats" },
  { href: "/account", label: "Account", icon: "account" },
];
