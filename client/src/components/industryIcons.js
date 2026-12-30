import {
  Award, Briefcase, Building2, FlaskConical, Globe, GraduationCap, Heart, Landmark, Leaf, MessageCircle,
  MoreHorizontal, Palette, Scale, Stethoscope, Trophy, Users, Wrench,
} from 'lucide-react';

export const ICONS_BY_NAME = {
  Landmark, Briefcase, FlaskConical, Heart, GraduationCap, Award, Users, MessageCircle,
  Stethoscope, Building2, Globe, Leaf, Wrench, Scale, Palette, Trophy, MoreHorizontal,
};

// The built-in list (used before the library is installed) carries no icon names.
const BUILT_IN = {
  professional_body: Landmark, trade_association: Briefcase, learned_society: FlaskConical, charity: Heart,
  education: GraduationCap, accreditation_body: Award, alumni: Users, club_community: MessageCircle,
};

export const industryIcon = (industry) => ICONS_BY_NAME[industry.icon] || BUILT_IN[industry.code] || MoreHorizontal;
