/**
 * Records for the events, learning and community content types. Pure: called by
 * buildOperations, which owns ids, files and ordering.
 *
 * History is simulated. Nothing here carries a meeting-provider link or asks
 * for one, issues a certificate, or writes to the CPD points ledger (which can
 * never be deleted).
 *
 * A conference, course or group is one thing made of many rows: each child row
 * names its `owner`, so removal keeps or removes them together.
 */

const DAY = 86400000;
const DEFAULT_LEADER = 'Chair';
const DEFAULT_MEMBER = 'Member';
const TRACK_COLOURS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#dc2626'];

const distinct = (values) => [...new Set(values)];

export function moduleBuilders(plan) {
  const { tenantId, id, add, of, has, urlOf, at, now, number, hex, slugify, unique, escapeHtml, members, organisationIds, note } = plan;

  const refs = (content, key, type) => [content[key] || []].flat().filter((value) => has(type, value));
  const byHash = (salt) => [...members.keys()].sort((a, b) => number(`${salt}:${a}`) - number(`${salt}:${b}`));
  const nameOf = (member) => `${member.first_name} ${member.last_name}`;
  const slugFor = (taken, title, recordId) => `${unique(taken, slugify(title))}-${recordId.slice(0, 6)}`;

  const speakerId = (key) => id('speaker', key);
  const speakerIds = (content) => refs(content, 'speakers', 'speaker').map(speakerId);

  function people() {
    for (const item of of('speaker')) {
      const { content } = item;
      // No email or member link: speaker award jobs then have nobody to reward or write to.
      add('speaker', {
        id: speakerId(item.key), tenant_id: tenantId, full_name: item.title, job_title: content.jobTitle || null,
        organization: content.company || null, biography: content.biography, profile_photo_url: urlOf(content.photo),
        is_active: true,
      }, { label: item.title });
    }
    for (const item of of('sponsor')) {
      const { content } = item;
      add('event_sponsor', {
        id: id('event_sponsor', item.key), tenant_id: tenantId, name: item.title, description: content.description,
        logo_url: urlOf(content.logo),
        organization_id: has('organisation', content.organisation) ? organisationIds.get(content.organisation) : null,
      }, { label: item.title });
    }
  }

  /** Authored registrations for an event, else a simulated share of the members. */
  function attendeesOf(item, past) {
    const authored = of('registration').filter((entry) => entry.content.event === item.key && members.has(entry.content.member));
    if (authored.length) {
      const seen = new Map();
      for (const entry of authored) seen.set(entry.content.member, entry.content.attendance !== 'missed');
      return [...seen].map(([key, attended]) => ({ key, member: members.get(key), attended: past && attended }));
    }
    const count = Math.min(12, Math.ceil(members.size * (past ? 0.6 : 0.4)));
    return byHash(item.key).slice(0, count).map((key, index) => {
      const reference = hex(`${tenantId}:${item.key}:${key}`).slice(0, 12).toUpperCase();
      return { key, member: members.get(key), attended: past && (index === 0 || number(`${reference}:attended`) % 4 !== 0) };
    });
  }

  const bookingDetails = (item, key, start) => {
    const reference = hex(`${tenantId}:${item.key}:${key}`).slice(0, 12).toUpperCase();
    return {
      booking_reference: `SMP-${reference}`,
      created_at: new Date(Math.min(now.getTime(), start.getTime()) - (2 + (number(reference) % 20)) * DAY).toISOString(),
    };
  };

  function conferences() {
    const slugs = new Set();
    for (const item of of('conference')) {
      const { content } = item;
      const own = { owner: id('complex_event', item.key) };
      const eventId = own.owner;
      const online = content.format === 'online';
      const sessions = of('conference_session').filter((session) => session.content.conference === item.key)
        .map((session) => {
          const day = Number(session.content.day) || 1;
          const start = at(Number(content.startsInDays) + day - 1, session.content.startTime);
          return { item: session, day, start, end: new Date(start.getTime() + Number(session.content.durationMinutes) * 60000) };
        })
        .sort((a, b) => a.start - b.start || a.item.key.localeCompare(b.item.key));
      // A session on a later day lengthens the conference rather than falling outside it.
      const days = Math.max(Number(content.days) || 1, ...sessions.map((session) => session.day));
      const start = at(Number(content.startsInDays), content.startTime);
      const end = new Date(Math.max(start.getTime() + 3600000,
        at(Number(content.startsInDays) + days - 1, '17:00').getTime(), ...sessions.map((session) => session.end.getTime())));
      const location = online ? 'Online' : content.location;
      add('complex_event', {
        id: eventId, tenant_id: tenantId, title: item.title, slug: slugFor(slugs, item.title, eventId),
        summary: content.summary, description: content.description || `<p>${escapeHtml(content.summary)}</p>`,
        event_type: 'Conference', start_date: start.toISOString(), end_date: end.toISOString(), timezone: plan.timezone,
        location, is_online: online, is_unlimited_registration: true, image_url: urlOf(content.image),
        status: 'published', attendance_tracking_enabled: false,
      }, { label: item.title });

      const tracks = new Map();
      for (const session of sessions) {
        const name = session.item.content.track.trim();
        if (!tracks.has(name.toLowerCase())) {
          tracks.set(name.toLowerCase(), add('complex_event_track', {
            id: id('complex_event_track', item.key, name.toLowerCase()), tenant_id: tenantId, complex_event_id: eventId,
            name, display_order: tracks.size, colour: TRACK_COLOURS[tracks.size % TRACK_COLOURS.length],
          }, { label: name, ...own }));
        }
      }
      const price = Number(content.price) || 0;
      const ticket = add('complex_event_ticket_class', {
        id: id('complex_event_ticket_class', item.key), tenant_id: tenantId, complex_event_id: eventId, name: 'Delegate',
        price, is_free: price === 0, visibility_mode: 'members_only', is_unlimited_tickets: true, all_tracks: true,
      }, { label: 'Delegate', ...own });

      sessions.forEach((session, order) => {
        const { content: fields, key, title } = session.item;
        const track = tracks.get(fields.track.trim().toLowerCase());
        session.id = id('complex_event_session', key);
        add('complex_event_session', {
          id: session.id, tenant_id: tenantId, complex_event_id: eventId, complex_event_track_id: track.id, title,
          description: fields.description, start_time: session.start.toISOString(), end_time: session.end.toISOString(),
          location: fields.room || location, is_online: online, display_order: order, speaker_ids: speakerIds(fields),
          cpd_points: fields.cpdPoints ?? null,
          // Never ask a meeting provider for anything.
          auto_create_zoom: false, zoom_registration_required: false, zoom_link_mode: 'manual',
        }, { label: title, ...own });
        add('complex_event_session_track', {
          id: id('complex_event_session_track', key), tenant_id: tenantId,
          complex_event_session_id: session.id, complex_event_track_id: track.id,
        }, { label: title, ...own });
      });

      const categories = new Map();
      for (const key of refs(content, 'sponsors', 'sponsor')) {
        const sponsor = of('sponsor').find((entry) => entry.key === key);
        const level = sponsor.content.level?.trim();
        const name = sponsor.content.kind === 'exhibitor' ? 'Exhibitors' : level ? `${level} sponsors` : 'Sponsors';
        if (!categories.has(name)) {
          categories.set(name, add('event_sponsor_category', {
            id: id('event_sponsor_category', item.key, name), tenant_id: tenantId, name, display_order: categories.size,
            event_id: eventId, event_type: 'complex',
          }, { label: name, ...own }));
        }
        add('event_sponsor_assignment', {
          id: id('event_sponsor_assignment', item.key, key), tenant_id: tenantId, event_id: eventId, event_type: 'complex',
          sponsor_id: id('event_sponsor', key), category_id: categories.get(name).id,
        }, { label: sponsor.title, ...own });
      }

      for (const { key, member, attended } of attendeesOf(item, end < now)) {
        const bookingId = id('complex_event_booking', item.key, key);
        add('complex_event_booking', {
          id: bookingId, tenant_id: tenantId, event_id: eventId, member_id: member.id,
          organization_id: member.organization_id, event_name: item.title, attendee_email: member.email,
          attendee_first_name: member.first_name, attendee_last_name: member.last_name,
          attendee_job_title: member.job_title, ticket_class_id: ticket.id, ticket_class_name: ticket.name,
          ticket_price: 0, total_paid: 0, payment_method: 'free', payment_status: 'free', status: 'confirmed',
          ...bookingDetails(item, key, start),
        }, { label: `${nameOf(member)}: ${item.title}`, ...own });
        if (!attended) continue;
        // The first session of each day, and most of the others.
        const seenDays = new Set();
        for (const session of sessions) {
          const first = !seenDays.has(session.day);
          seenDays.add(session.day);
          if (!first && number(`${bookingId}:${session.id}`) % 3 === 0) continue;
          add('complex_event_session_checkin', {
            id: id('complex_event_session_checkin', item.key, key, session.item.key), tenant_id: tenantId,
            complex_event_id: eventId, booking_id: bookingId, session_id: session.id,
            token: hex(`${tenantId}:checkin:${bookingId}:${session.id}`).slice(0, 48),
            checked_in_at: session.start.toISOString(),
          }, { label: `${nameOf(member)}: ${session.item.title}`, ...own });
        }
      }
    }
  }

  /** Courses with every course they require listed before them; loops are cut. */
  function coursePathways() {
    const courses = new Map(of('course').map((item) => [item.key, item]));
    const requires = new Map();
    const ordered = [];
    const state = new Map();
    const visit = (key) => {
      state.set(key, 'visiting');
      const needed = [];
      for (const other of refs(courses.get(key).content, 'prerequisites', 'course')) {
        if (other === key || state.get(other) === 'visiting') {
          note('course', courses.get(key).title, 'A prerequisite that would form a loop was left out');
          continue;
        }
        if (!state.has(other)) visit(other);
        needed.push(other);
      }
      requires.set(key, needed);
      state.set(key, 'done');
      ordered.push(courses.get(key));
    };
    for (const key of courses.keys()) if (!state.has(key)) visit(key);
    return { ordered, requires };
  }

  function learning() {
    const { ordered, requires } = coursePathways();
    const slugs = new Set();
    const completed = new Map();
    const statusOf = new Map();
    for (const item of ordered) {
      const { content } = item;
      const courseId = id('lms_course', item.key);
      const own = { owner: courseId };
      const modules = of('course_module').filter((entry) => entry.content.course === item.key)
        .sort((a, b) => a.content.order - b.content.order);
      const moduleKeys = modules.map((entry) => entry.key);
      const moduleRank = (lesson) => {
        const index = moduleKeys.indexOf(lesson.content.module);
        return index === -1 ? -1 : index;
      };
      const lessons = of('lesson').filter((entry) => entry.content.course === item.key)
        .sort((a, b) => moduleRank(a) - moduleRank(b) || a.content.order - b.content.order || a.key.localeCompare(b.key));

      // Publication rules: a course is published only with something to study, and
      // only when everything that must be completed first is published too.
      let status = content.publication === 'draft' ? 'draft' : 'published';
      const unpublished = requires.get(item.key).some((key) => statusOf.get(key) !== 'published');
      if (status === 'published' && (!lessons.length || unpublished)) {
        status = 'draft';
        note('course', item.title, lessons.length
          ? 'Kept as a draft: a course to complete first is not published'
          : 'Kept as a draft: it has no lessons');
      }
      statusOf.set(item.key, status);

      const tutor = has('member', content.tutor) ? members.get(content.tutor) : null;
      add('lms_course', {
        id: courseId, tenant_id: tenantId, title: item.title, slug: slugFor(slugs, item.title, courseId),
        description: content.description,
        learning_objectives: String(content.objectives || '').split('\n').map((line) => line.trim()).filter(Boolean),
        category: content.category || null, estimated_duration_minutes: content.durationMinutes ?? null,
        cpd_points: content.cpdPoints ?? null, banner_image_url: urlOf(content.image),
        tutor_member_id: tutor?.id || null, tutor_name: tutor ? nameOf(tutor) : null, tutor_title: tutor?.job_title || null,
        status, published_at: status === 'published' ? at(-30, '09:00').toISOString() : null,
        visibility: 'members_only', enrolment_mode: 'open',
      }, { label: item.title });

      modules.forEach((module) => add('lms_course_module', {
        id: id('lms_course_module', module.key), tenant_id: tenantId, course_id: courseId, title: module.title,
        description: module.content.description || '', sort_order: module.content.order,
      }, { label: module.title, ...own }));

      const lessonRows = lessons.map((lesson) => {
        const row = add('lms_lesson', {
          id: id('lms_lesson', lesson.key), tenant_id: tenantId, course_id: courseId,
          module_id: moduleKeys.includes(lesson.content.module) ? id('lms_course_module', lesson.content.module) : null,
          title: lesson.title, summary: lesson.content.summary || '', sort_order: lesson.content.order,
          estimated_duration_minutes: lesson.content.durationMinutes ?? null,
        }, { label: lesson.title, ...own });
        add('lms_lesson_block', {
          id: id('lms_lesson_block', lesson.key), tenant_id: tenantId, course_id: courseId, lesson_id: row.id,
          block_type: 'rich_text', title: '', sort_order: 0, content: { html: lesson.content.body }, assessment_id: null,
        }, { label: lesson.title, ...own });
        return { ...row, key: lesson.key };
      });

      // A quiz sits in a lesson, so a course without lessons takes no assessment.
      of('assessment').filter((entry) => entry.content.course === item.key).forEach((assessment, order) => {
        const lesson = lessonRows.find((row) => row.key === assessment.content.lesson) || lessonRows.at(-1);
        if (!lesson) {
          note('assessment', assessment.title, 'Its course has no lessons');
          return;
        }
        const assessmentId = id('lms_assessment', assessment.key);
        add('lms_assessment', {
          id: assessmentId, tenant_id: tenantId, course_id: courseId, module_id: lesson.module_id, lesson_id: lesson.id,
          title: assessment.title, description: assessment.content.description || '', assessment_type: 'quiz',
          passing_score_percent: assessment.content.passingScore, sort_order: order,
        }, { label: assessment.title, ...own });
        of('assessment_question').filter((entry) => entry.content.assessment === assessment.key).forEach((question, index) => {
          const fields = question.content;
          const options = ['A', 'B', 'C', 'D'].filter((letter) => fields[`option${letter}`])
            .map((letter) => ({ id: `opt_${letter.toLowerCase()}`, label: fields[`option${letter}`] }));
          const correct = `opt_${String(fields.correct).toLowerCase()}`;
          add('lms_assessment_question', {
            id: id('lms_assessment_question', question.key), tenant_id: tenantId, assessment_id: assessmentId,
            question_type: 'multiple_choice', prompt: fields.question, options,
            correct_answer: options.some((option) => option.id === correct) ? correct : options[0].id,
            points: 1, explanation: fields.explanation || '', sort_order: index,
          }, { label: question.title, ...own });
        });
        add('lms_lesson_block', {
          id: id('lms_lesson_block', assessment.key), tenant_id: tenantId, course_id: courseId, lesson_id: lesson.id,
          block_type: 'quiz', title: assessment.title, sort_order: order + 1, content: { assessment_type: 'quiz' },
          assessment_id: assessmentId,
        }, { label: assessment.title, ...own });
      });

      for (const key of requires.get(item.key)) {
        add('lms_course_prerequisite', {
          id: id('lms_course_prerequisite', item.key, key), tenant_id: tenantId, course_id: courseId,
          prerequisite_course_id: id('lms_course', key),
        }, { label: item.title, ...own });
      }

      completed.set(item.key, new Set());
      if (status !== 'published') continue;
      const authored = of('course_record').filter((entry) => entry.content.course === item.key && members.has(entry.content.member));
      const records = authored.length
        ? [...new Map(authored.map((entry) => [entry.content.member,
          { key: entry.content.member, done: entry.content.progress === 'completed', daysAgo: Number(entry.content.daysAgo) || 0 }])).values()]
        // Simulated learners have always completed what the pathway requires first.
        : byHash('learners').filter((key) => requires.get(item.key).every((other) => completed.get(other).has(key))).slice(0, 5)
          .map((key, index) => ({ key, done: index < 3, daysAgo: 7 + (number(`${item.key}:${key}`) % 60) }));

      for (const record of records) {
        const member = members.get(record.key);
        const enrolmentId = id('lms_enrolment', item.key, record.key);
        const happened = at(-record.daysAgo, '12:00');
        const started = new Date(happened.getTime() - (record.done ? 14 : 0) * DAY).toISOString();
        const studied = lessonRows.slice(0, record.done ? lessonRows.length : Math.floor(lessonRows.length / 2));
        const label = `${nameOf(member)}: ${item.title}`;
        if (record.done) completed.get(item.key).add(record.key);
        add('lms_enrolment', {
          id: enrolmentId, tenant_id: tenantId, course_id: courseId, member_id: member.id,
          status: record.done ? 'completed' : 'active', source: 'admin',
          progress_percent: record.done ? 100 : Math.round((studied.length / lessonRows.length) * 100),
          enrolled_at: started, started_at: started, completed_at: record.done ? happened.toISOString() : null,
        }, { label, ...own });
        for (const lesson of studied) {
          add('lms_lesson_progress', {
            id: id('lms_lesson_progress', item.key, record.key, lesson.key), tenant_id: tenantId,
            enrolment_id: enrolmentId, course_id: courseId, lesson_id: lesson.id, member_id: member.id,
            status: 'completed', started_at: started, completed_at: happened.toISOString(),
          }, { label, ...own });
        }
        if (!record.done) continue;
        // The CPD record. Every follow-up job is marked as having nothing to do.
        add('lms_course_completion', {
          id: id('lms_course_completion', item.key, record.key), tenant_id: tenantId, enrolment_id: enrolmentId,
          course_id: courseId, member_id: member.id, completed_at: happened.toISOString(),
          completion_method: 'admin_override', cpd_points_awarded: content.cpdPoints ?? null,
          cpd_award_status: 'not_applicable', certificate_status: 'not_applicable', completion_email_status: 'not_applicable',
        }, { label, ...own });
      }
    }
  }

  function community() {
    const limit = plan.maxMemberGroups;
    const joined = new Map();
    const names = new Set(plan.takenGroupNames.map((name) => String(name).toLowerCase()));
    const groupOrder = of('member_group');
    groupOrder.forEach((item, position) => {
      const { content } = item;
      const groupId = id('member_group', item.key);
      const own = { owner: groupId };
      const name = unique(names, item.title, (n) => ` (${n})`);
      const discussions = of('discussion').filter((entry) => entry.content.group === item.key && members.has(entry.content.author));
      const replies = (discussion) => of('discussion_reply')
        .filter((entry) => entry.content.discussion === discussion.key && members.has(entry.content.author))
        .sort((a, b) => a.content.daysAfter - b.content.daysAfter || a.key.localeCompare(b.key));

      const authored = of('group_role').filter((entry) => entry.content.group === item.key && members.has(entry.content.member));
      const people = new Map();
      for (const entry of authored) {
        people.set(entry.content.member, { role: entry.content.role.trim(), leader: entry.content.leadership === 'yes' });
      }
      if (!authored.length) {
        byHash(item.key).slice(0, 4).forEach((key, index) => {
          people.set(key, { role: index ? DEFAULT_MEMBER : DEFAULT_LEADER, leader: index === 0 });
        });
      }
      for (const discussion of discussions) {
        for (const entry of [discussion, ...replies(discussion)]) {
          if (!people.has(entry.content.author)) people.set(entry.content.author, { role: DEFAULT_MEMBER, leader: false });
        }
      }
      for (const key of [...people.keys()]) {
        const count = joined.get(key) || 0;
        if (limit !== null && count >= limit) {
          people.delete(key);
          note('group_role', `${nameOf(members.get(key))}: ${name}`, 'The member’s role limits how many groups they can join');
        } else joined.set(key, count + 1);
      }

      add('member_group', {
        id: groupId, tenant_id: tenantId, name, description: content.description, about_the_group: content.about || null,
        header_image_url: urlOf(content.image), is_active: true, is_public: false,
        // Trial users must be able to open and join sample groups straight away.
        allow_self_join: true, default_self_join_role: DEFAULT_MEMBER,
        forum_enabled: true,
        roles: distinct([...[...people.values()].map((person) => person.role), DEFAULT_MEMBER]),
        leadership_roles: distinct([...people.values()].filter((person) => person.leader).map((person) => person.role)),
      }, { label: name });
      for (const [key, person] of people) {
        add('member_group_assignment', {
          id: id('member_group_assignment', item.key, key), tenant_id: tenantId, group_id: groupId,
          member_id: members.get(key).id, group_role: person.role, assignment_source: 'manual',
        }, { label: `${nameOf(members.get(key))}: ${name}`, ...own });
      }

      if (!discussions.length) return;
      const categoryId = id('forum_category', item.key);
      add('forum_category', {
        id: categoryId, tenant_id: tenantId, group_id: groupId, name: `${name} discussions`,
        slug: `${slugify(name)}-${categoryId.slice(0, 6)}`, is_active: true, display_order: position,
      }, { label: name, ...own });
      const slugs = new Set();
      for (const discussion of discussions) {
        const threadId = id('forum_thread', discussion.key);
        const opened = at(-Number(discussion.content.postedDaysAgo), '10:00').getTime();
        const posts = [discussion, ...replies(discussion)].map((entry, index) => ({
          entry,
          at: new Date(Math.min(now.getTime(),
            opened + (index ? Number(entry.content.daysAfter) * DAY + index * 60000 : 0))).toISOString(),
        })).sort((a, b) => a.at.localeCompare(b.at));
        const last = posts.at(-1);
        add('forum_thread', {
          id: threadId, tenant_id: tenantId, category_id: categoryId, title: discussion.title,
          slug: slugFor(slugs, discussion.title, threadId), created_by: members.get(discussion.content.author).id,
          created_by_type: 'member', post_count: posts.length, last_post_at: last.at,
          last_post_by: members.get(last.entry.content.author).id, created_at: new Date(opened).toISOString(),
        }, { label: discussion.title, ...own });
        for (const { entry, at: posted } of posts) {
          const postId = id('forum_post', entry.key);
          const author = entry.content.author;
          const likers = [...people.keys()].filter((key) => key !== author)
            .sort((a, b) => number(`${entry.key}:${a}`) - number(`${entry.key}:${b}`))
            .slice(0, number(entry.key) % 3);
          add('forum_post', {
            id: postId, tenant_id: tenantId, thread_id: threadId, content: entry.content.body,
            created_by: members.get(author).id, created_by_type: 'member', created_at: posted,
            reaction_count: likers.length,
          }, { label: discussion.title, ...own });
          for (const key of likers) {
            add('forum_reaction', {
              id: id('forum_reaction', entry.key, key), tenant_id: tenantId, post_id: postId,
              member_id: members.get(key).id, reaction_type: 'like',
            }, { label: discussion.title, ...own });
          }
        }
      }
    });
  }

  return { people, conferences, learning, community, attendeesOf, bookingDetails, speakerIds };
}

/** Write order: anything referred to comes before whatever refers to it. */
export const MODULE_TABLES = [
  'speaker', 'event_sponsor', 'event', 'booking',
  'complex_event', 'complex_event_track', 'complex_event_ticket_class', 'complex_event_session',
  'complex_event_session_track', 'event_sponsor_category', 'event_sponsor_assignment', 'complex_event_booking',
  'complex_event_session_checkin',
  'lms_course', 'lms_course_module', 'lms_lesson', 'lms_assessment', 'lms_assessment_question', 'lms_lesson_block',
  'lms_course_prerequisite', 'lms_enrolment', 'lms_lesson_progress', 'lms_course_completion',
  'member_group', 'member_group_assignment', 'member_group_linked_event', 'member_group_connection',
  'member_group_connection_message', 'forum_category', 'forum_thread', 'forum_post', 'forum_reaction',
];
