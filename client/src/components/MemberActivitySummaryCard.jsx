import React from "react";
import { format } from "date-fns";
import { Activity, CalendarDays, Clock, LogIn, Smartphone } from "lucide-react";
import { Card, CardContent } from "./ui/card.jsx";

export const EMPTY_TIMESTAMP_LABEL = "Not recorded";
const DEFAULT_DATE_FORMAT = "dd MMM yyyy";

export function formatActivityDate(value, dateFormat = DEFAULT_DATE_FORMAT, formatDateFn = null) {
  if (!value) return EMPTY_TIMESTAMP_LABEL;
  if (typeof formatDateFn === "function") {
    const formatted = formatDateFn(value);
    if (formatted && formatted !== "-") return formatted;
    return EMPTY_TIMESTAMP_LABEL;
  }
  try {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return EMPTY_TIMESTAMP_LABEL;
    return format(parsed, dateFormat || DEFAULT_DATE_FORMAT);
  } catch {
    return EMPTY_TIMESTAMP_LABEL;
  }
}

export function formatActivityTimestamp(value, dateFormat = DEFAULT_DATE_FORMAT) {
  if (!value) return EMPTY_TIMESTAMP_LABEL;
  try {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return EMPTY_TIMESTAMP_LABEL;
    return format(parsed, `${dateFormat || DEFAULT_DATE_FORMAT}, HH:mm`);
  } catch {
    return EMPTY_TIMESTAMP_LABEL;
  }
}

export default function MemberActivitySummaryCard({
  member,
  memberLabel = "Member",
  formatDate = null,
  dateFormat = DEFAULT_DATE_FORMAT,
}) {
  if (!member) return null;

  const items = [
    {
      key: "created_on",
      label: `${memberLabel} Since`,
      value: formatActivityDate(member.created_on, dateFormat, formatDate),
      raw: member.created_on,
      testId: "text-member-created-date",
      Icon: CalendarDays,
      iconBg: "bg-purple-100",
      iconColor: "text-purple-600",
    },
    {
      key: "last_login",
      label: "Last Login",
      value: formatActivityTimestamp(member.last_login, dateFormat),
      raw: member.last_login,
      testId: "text-member-last-login",
      Icon: LogIn,
      iconBg: "bg-blue-100",
      iconColor: "text-blue-600",
    },
    {
      key: "last_activity",
      label: "Last Activity",
      value: formatActivityTimestamp(member.last_activity, dateFormat),
      raw: member.last_activity,
      testId: "text-member-last-activity",
      Icon: Activity,
      iconBg: "bg-emerald-100",
      iconColor: "text-emerald-600",
    },
    {
      key: "last_mobile_login",
      label: "Last Mobile App Login",
      value: formatActivityTimestamp(member.last_mobile_login, dateFormat),
      raw: member.last_mobile_login,
      testId: "text-member-last-mobile-login",
      Icon: Smartphone,
      iconBg: "bg-indigo-100",
      iconColor: "text-indigo-600",
    },
    {
      key: "last_mobile_activity",
      label: "Last Mobile Activity",
      value: formatActivityTimestamp(member.last_mobile_activity, dateFormat),
      raw: member.last_mobile_activity,
      testId: "text-member-last-mobile-activity",
      Icon: Clock,
      iconBg: "bg-amber-100",
      iconColor: "text-amber-600",
    },
  ];

  return (
    <Card data-testid="card-member-activity-summary">
      <CardContent className="py-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {items.map(({ key, label, value, raw, testId, Icon, iconBg, iconColor }) => {
            const isRecorded = value !== EMPTY_TIMESTAMP_LABEL;
            return (
              <div key={key} className="flex items-center gap-3 min-w-0">
                <div className={`w-10 h-10 rounded-lg ${iconBg} flex items-center justify-center shrink-0`}>
                  <Icon className={`w-5 h-5 ${iconColor}`} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-slate-500 truncate">{label}</p>
                  <p
                    className={`text-sm truncate ${isRecorded ? "font-medium text-slate-900" : "font-normal text-slate-400"}`}
                    data-testid={testId}
                    title={isRecorded && raw ? String(raw) : undefined}
                  >
                    {value}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
