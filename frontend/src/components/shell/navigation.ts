export type NavItem = {
  href: "/" | "/positions" | "/manage" | "/settings";
  label: string;
  title: string;
};

export const navItems: NavItem[] = [
  { href: "/", label: "Overview", title: "Overview" },
  { href: "/positions", label: "Positions", title: "Positions" },
  { href: "/manage", label: "Manage", title: "Manage" },
  { href: "/settings", label: "Settings", title: "Settings" },
];

export function titleForPath(pathname: string) {
  return navItems.find((item) => item.href === pathname)?.title ?? "Mandate";
}
