import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Boxes,
  CalendarCheck2,
  CalendarDays,
  Factory,
  HandCoins,
  LayoutDashboard,
  ReceiptIndianRupee,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Users,
  UserCheck,
  Wallet,
} from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  enabled: boolean;
  phaseBadge?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const ERP_NAVIGATION: NavGroup[] = [
  {
    title: "Overview",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        href: "/",
        icon: LayoutDashboard,
        enabled: true,
      },
    ],
  },
  {
    title: "Workforce & Payroll",
    items: [
      {
        id: "employees",
        label: "Employees",
        href: "/employees",
        icon: Users,
        enabled: true,
      },
      {
        id: "attendance",
        label: "Attendance",
        href: "/attendance",
        icon: CalendarCheck2,
        enabled: true,
      },
      {
        id: "holidays",
        label: "Holidays",
        href: "/holidays",
        icon: CalendarDays,
        enabled: true,
      },
      {
        id: "advances",
        label: "Advance Payments",
        href: "/advances",
        icon: HandCoins,
        enabled: true,
      },
      {
        id: "payroll",
        label: "Salary & Payroll",
        href: "/payroll",
        icon: Wallet,
        enabled: true,
      },
    ],
  },
  {
    title: "Operations & Finance",
    items: [
      {
        id: "customers",
        label: "Customers",
        href: "/customers",
        icon: UserCheck,
        enabled: false,
        phaseBadge: "Phase 4",
      },
      {
        id: "orders",
        label: "Orders",
        href: "/orders",
        icon: ShoppingBag,
        enabled: false,
        phaseBadge: "Phase 4",
      },
      {
        id: "inventory",
        label: "Inventory",
        href: "/inventory",
        icon: Boxes,
        enabled: false,
        phaseBadge: "Phase 4",
      },
      {
        id: "production",
        label: "Production",
        href: "/production",
        icon: Factory,
        enabled: false,
        phaseBadge: "Phase 4",
      },
      {
        id: "expenses",
        label: "Expenses",
        href: "/expenses",
        icon: ReceiptIndianRupee,
        enabled: false,
        phaseBadge: "Phase 4",
      },
    ],
  },
  {
    title: "System",
    items: [
      {
        id: "reports",
        label: "Reports",
        href: "/reports",
        icon: BarChart3,
        enabled: false,
        phaseBadge: "Phase 5",
      },
      {
        id: "settings",
        label: "Settings",
        href: "/settings",
        icon: Settings,
        enabled: false,
        phaseBadge: "Phase 5",
      },
      {
        id: "account",
        label: "Account & Security",
        href: "/account",
        icon: ShieldCheck,
        enabled: true,
      },
    ],
  },
];
