import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { ExternalLink, Handshake, Image } from "lucide-react";
import {
  groupMemberGroupSponsors,
  sanitizeSponsorWebsiteUrl,
} from "../../../../shared/memberGroupSponsorGroups.js";

export default function MemberGroupSponsorsCard({
  sponsors = [],
  categories = [],
  assignments = [],
  className = "",
}) {
  const groupedSponsors = useMemo(() => {
    if (!assignments?.length || !sponsors?.length) return [];
    return groupMemberGroupSponsors(sponsors, assignments, categories);
  }, [sponsors, assignments, categories]);

  if (groupedSponsors.length === 0) return null;

  return (
    <Card className={`border-slate-200 ${className}`.trim()} data-testid="card-member-group-sponsors">
      <CardContent className="p-6">
        <div className="flex items-center gap-2 mb-4">
          <Handshake className="w-5 h-5 text-blue-600" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-900" data-testid="text-group-sponsors-heading">
            Sponsors
          </h2>
        </div>

        <div className="space-y-6">
          {groupedSponsors.map((group, gi) => (
            <div key={group.id || `uncategorised-${gi}`}>
              {group.name && (
                <h3
                  className="text-sm font-medium text-slate-500 uppercase tracking-wider mb-3"
                  data-testid={`text-group-sponsor-category-${gi}`}
                >
                  {group.name}
                </h3>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {group.sponsors.map((sponsor) => (
                  <GroupSponsorItem key={sponsor.id} sponsor={sponsor} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function GroupSponsorItem({ sponsor }) {
  const safeWebsiteUrl = sanitizeSponsorWebsiteUrl(sponsor.website_url);

  const cardInner = (
    <div
      className="flex h-full min-w-0 flex-col items-center text-center gap-2 p-4 rounded-lg border border-slate-100 bg-slate-50/50"
      data-testid={`group-sponsor-item-${sponsor.id}`}
    >
      {sponsor.logo_url ? (
        <img
          src={sponsor.logo_url}
          alt={sponsor.name}
          className="w-24 h-16 object-contain"
          data-testid={`img-group-sponsor-${sponsor.id}`}
        />
      ) : (
        <div className="w-24 h-16 flex items-center justify-center">
          <Image className="h-8 w-8 text-slate-200" aria-hidden="true" />
        </div>
      )}

      <span className="min-w-0 max-w-full text-sm font-semibold text-slate-800 leading-tight break-words [overflow-wrap:anywhere]">
        {sponsor.name}
      </span>

      {sponsor.sponsorship_detail && (
        <span
          className="min-w-0 max-w-full rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 break-words [overflow-wrap:anywhere]"
          data-testid={`text-group-sponsor-note-${sponsor.id}`}
        >
          {sponsor.sponsorship_detail}
        </span>
      )}

      {sponsor.description && (
        <span className="min-w-0 max-w-full text-xs text-slate-600 line-clamp-3 break-words [overflow-wrap:anywhere]">
          {sponsor.description}
        </span>
      )}

      {safeWebsiteUrl && (
        <span className="mt-auto inline-flex items-center gap-1 pt-1 text-xs font-medium text-blue-600">
          Visit website
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </span>
      )}
    </div>
  );

  if (safeWebsiteUrl) {
    return (
      <a
        href={safeWebsiteUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="block h-full min-w-0 hover:ring-2 hover:ring-blue-200 rounded-lg transition-shadow"
        data-testid={`link-group-sponsor-${sponsor.id}`}
      >
        {cardInner}
      </a>
    );
  }

  return cardInner;
}
