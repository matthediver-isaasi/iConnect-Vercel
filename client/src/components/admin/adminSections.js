import { Building2, Palette, Globe, Settings, Users, BarChart3, Plug, Mail, Clock, Earth, BookOpen, LifeBuoy, AlertTriangle } from "lucide-react";

// Billing lives inside Plan & usage.
export const ADMIN_SECTIONS = [
  {
    title: "Your organisation",
    items: [
      { title: "Organisation details", description: "Registered name, address and VAT number", icon: Building2, href: "/admin/organisation-details" },
      { title: "Branding", description: "Colours, fonts and styling", icon: Palette, href: "/admin/branding" },
      { title: "Domains", description: "Custom domains and subdomains", icon: Globe, href: "/admin/domains" },
      { title: "Workspace settings", description: "Name, logo and basic configuration", icon: Settings, href: "/admin/settings" },
    ],
  },
  {
    title: "Team and plan",
    items: [
      { title: "Team", description: "Manage your administrators", icon: Users, href: "/admin/team" },
      { title: "Plan & billing", description: "Your plan, usage and payments", icon: BarChart3, href: "/admin/plan-usage" },
    ],
  },
  {
    title: "Connections and activity",
    items: [
      { title: "Integrations", description: "Payments, accounting, Zoom and more", icon: Plug, href: "/admin/integrations" },
      { title: "Email logs", description: "Delivery and statistics", icon: Mail, href: "/admin/email-logs" },
      { title: "Payments needing attention", description: "Records waiting for someone to act", icon: AlertTriangle, href: "/admin/payment-attention" },
      { title: "Scheduled tasks", description: "History of automated tasks", icon: Clock, href: "/admin/scheduled-tasks" },
      { title: "LMIC country list", description: "Low and middle income countries for dashboard filters", icon: Earth, href: "/admin/lmic-countries" },
    ],
  },
  {
    title: "Help and support",
    items: [
      { title: "Help Center", description: "Guides and answers", icon: BookOpen, href: "/admin/help" },
      { title: "Support", description: "Raise and follow requests to the isaasi team", icon: LifeBuoy, href: "/admin/support" },
    ],
  },
];
