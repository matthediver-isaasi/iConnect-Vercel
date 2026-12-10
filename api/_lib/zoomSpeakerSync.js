export const emailKey = value => String(value || '').trim().toLowerCase();
export const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function classifySpeakerRecord(id, speaker) {
  const speakerId = String(id ?? speaker?.id ?? '');
  if (!speaker || speaker.found === false) {
    return {
      id: speakerId,
      name: null,
      email: null,
      status: 'missing_speaker',
      registered: false,
      reason: 'Speaker record no longer exists',
    };
  }
  const rawName = String(speaker.full_name ?? speaker.name ?? '').trim();
  const rawEmail = String(speaker.email ?? '').trim();
  const normalizedEmail = emailKey(rawEmail);
  if (!rawEmail) {
    return {
      id: speakerId,
      name: rawName || null,
      email: null,
      status: 'missing_email',
      registered: false,
      reason: 'Missing email address',
    };
  }
  if (!validEmail(normalizedEmail)) {
    return {
      id: speakerId,
      name: rawName || null,
      email: rawEmail,
      status: 'invalid_email',
      registered: false,
      reason: 'Invalid email address',
    };
  }
  if (!rawName) {
    return {
      id: speakerId,
      name: null,
      email: rawEmail,
      status: 'missing_name',
      registered: false,
      reason: 'Missing speaker name',
    };
  }
  return {
    id: speakerId,
    name: rawName,
    email: normalizedEmail,
    status: 'not_registered',
    registered: false,
    reason: 'Not yet registered in Zoom',
  };
}

function summarizeSpeakerOutcomes(records) {
  const counts = {
    total: records.length,
    registered: 0,
    notRegistered: 0,
    missingEmail: 0,
    missingName: 0,
    missingSpeaker: 0,
    uncertain: 0,
  };
  for (const rec of records) {
    if (rec.status === 'uncertain') {
      counts.registered++;
      counts.uncertain++;
    } else if (rec.registered) {
      counts.registered++;
    } else if (rec.status === 'not_registered') {
      counts.notRegistered++;
    } else if (rec.status === 'missing_email' || rec.status === 'invalid_email') {
      counts.missingEmail++;
    } else if (rec.status === 'missing_name') {
      counts.missingName++;
    } else if (rec.status === 'missing_speaker') {
      counts.missingSpeaker++;
    }
  }
  return counts;
}

// Reconcile current saved speaker records against the latest sync job and
// mirrored Zoom panelists without trusting stale email addresses.
export function buildSpeakerSyncReport({ speakerIds = [], speakersById = new Map(), job = null, panelistEmails = new Set() } = {}) {
  const uniqueIds = [];
  const seen = new Set();
  for (const rawId of speakerIds || []) {
    const id = String(rawId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }

  const speakerMap = speakersById instanceof Map
    ? speakersById
    : new Map(Object.entries(speakersById || {}));
  const mirroredEmails = new Set();
  for (const email of panelistEmails || []) {
    const key = emailKey(email);
    if (key) mirroredEmails.add(key);
  }

  const managed = job?.managed && typeof job.managed === 'object' ? job.managed : {};
  const recordedSpeakers = Array.isArray(job?.summary?.speakers) ? job.summary.speakers : [];
  const recordedById = new Map();
  const recordedByEmail = new Map();
  for (const entry of recordedSpeakers) {
    if (!entry || typeof entry !== 'object') continue;
    const entryId = String(entry.id || '');
    const entryEmail = emailKey(entry.email);
    if (entryId) recordedById.set(entryId, entry);
    if (entryEmail && entry.registered) {
      const existing = recordedByEmail.get(entryEmail);
      if (!existing || entry.status === 'uncertain') recordedByEmail.set(entryEmail, entry);
    }
  }

  const speakers = uniqueIds.map((id) => {
    const row = speakerMap.get(id);
    const base = classifySpeakerRecord(id, row ? { ...row, found: true } : null);
    if (base.status !== 'not_registered') return base;

    const email = base.email;
    const byId = recordedById.get(id);
    const byEmail = recordedByEmail.get(email);
    const recorded = (byId && emailKey(byId.email) === email && byId.registered)
      ? byId
      : byEmail;
    const managedEntry = managed[email];

    if (recorded?.status === 'uncertain' || managedEntry?.uncertain) {
      return {
        ...base,
        status: 'uncertain',
        registered: true,
        reason: 'Registered in Zoom; ownership needs review',
      };
    }
    if (recorded?.registered || (managedEntry?.owned && managedEntry?.id) || mirroredEmails.has(email)) {
      return {
        ...base,
        status: 'registered',
        registered: true,
        reason: null,
      };
    }
    return base;
  });

  const counts = summarizeSpeakerOutcomes(speakers);
  const byIdObj = {};
  const attentionSpeakers = [];
  for (const sp of speakers) {
    byIdObj[sp.id] = sp;
    if (['missing_email', 'invalid_email', 'missing_name', 'missing_speaker', 'uncertain'].includes(sp.status)) {
      attentionSpeakers.push(sp);
    }
  }

  return {
    counts,
    speakers,
    speakersById: byIdObj,
    attentionSpeakers,
  };
}

// Zoom can acknowledge an add without echoing the panelist identity. Only
// after a successful POST may a complete read-back establish the created ID.
export async function resolveCreatedZoomPanelist(response, person, list) {
  const echoed = response?.panelists?.filter(p => emailKey(p.email) === emailKey(person.email)) || [];
  if (echoed.length === 1 && echoed[0].id) return echoed[0];
  const matches = (await list()).filter(p => emailKey(p.email) === emailKey(person.email));
  if (matches.length !== 1 || !matches[0].id) {
    throw new Error('Successful Zoom panelist addition could not be verified. The next attempt will reconcile without resending.');
  }
  return matches[0];
}

// No ambient credentials or database: exercised with fake providers in tests.
export async function reconcileZoomSpeakers(job, io) {
  const managed = structuredClone(job.managed || {});
  const speakerRecords = [];
  const desired = new Map();
  const summary = {
    added: 0,
    removed: 0,
    matched: 0,
    invalidSpeakers: 0,
    uncertain: 0,
    total: 0,
    registered: 0,
    notRegistered: 0,
    missingEmail: 0,
    missingName: 0,
    missingSpeaker: 0,
    speakers: [],
  };
  for (const speaker of job.desired || []) {
    const rec = classifySpeakerRecord(speaker?.id, speaker);
    speakerRecords.push(rec);
    if (rec.status !== 'not_registered') {
      summary.invalidSpeakers++;
    } else if (!desired.has(rec.email)) {
      desired.set(rec.email, { name: rec.name, records: [rec] });
    } else {
      desired.get(rec.email).records.push(rec);
    }
  }
  const syncSummary = () => {
    const counts = summarizeSpeakerOutcomes(speakerRecords);
    summary.total = counts.total;
    summary.registered = counts.registered;
    summary.notRegistered = counts.notRegistered;
    summary.missingEmail = counts.missingEmail;
    summary.missingName = counts.missingName;
    summary.missingSpeaker = counts.missingSpeaker;
    summary.speakers = speakerRecords;
  };
  const checkpoint = patch => {
    syncSummary();
    return io.save({ managed, summary, ...patch });
  };
  const fence = async () => {
    if (!await io.fence()) throw new Error('Speakers changed during synchronisation; retrying the latest selection.');
  };
  try {
    if (job.webinar_status !== 'scheduled' || !Number.isFinite(Date.parse(job.start_time))
      || Date.parse(job.start_time) <= Date.now()) {
      await checkpoint({ status: 'attention', error: 'Panelists can only be synchronised before a scheduled webinar starts.' });
      return;
    }
    if (job.duplicate_targets) throw new Error('Multiple local records identify this webinar. Review the webinar links before synchronising.');
    const panelists = await io.list();
    const live = new Map();
    for (const person of panelists) {
      const email = emailKey(person.email);
      if (!person.id || !validEmail(email) || live.has(email)) throw new Error('Zoom returned incomplete or duplicate panelist identities. No removal was attempted.');
      live.set(email, person);
    }
    for (const [email, entry] of desired) {
      const { name, records } = entry;
      if (io.expired()) { await checkpoint({ status: 'pending' }); return; }
      let person = live.get(email);
      const ours = managed[email];
      if (person && ours?.owned && ours.id === person.id && ours.name !== name) {
        // Zoom has no panelist rename operation: replace only our own entry.
        await fence();
        await io.remove(person.id);
        delete managed[email]; live.delete(email); person = null; summary.removed++;
        await checkpoint({});
      }
      if (person) {
        summary.matched++;
        if (ours?.creating) {
          // The prior response was lost. Do not resend an invitation or assume
          // ownership of a panelist that might have been added manually.
          managed[email] = { id: person.id, name, owned: false, uncertain: true };
          await checkpoint({});
        }
        const isUncertain = Boolean(managed[email]?.uncertain);
        if (isUncertain) summary.uncertain++;
        for (const rec of records) {
          rec.status = isUncertain ? 'uncertain' : 'matched';
          rec.registered = true;
          rec.reason = isUncertain ? 'Registered in Zoom; ownership needs review' : null;
        }
        continue;
      }
      await fence();
      managed[email] = { name, creating: true, owned: false };
      await checkpoint({});
      await fence();
      const added = await io.add({ name, email });
      if (!added?.id || emailKey(added.email) !== email) throw new Error('Zoom panelist response needs verification. The next attempt will check Zoom before sending again.');
      managed[email] = { name, id: added.id, owned: true };
      summary.added++;
      for (const rec of records) {
        rec.status = 'added';
        rec.registered = true;
        rec.reason = null;
      }
      await checkpoint({});
    }
    // An incomplete desired set is never authority to delete existing entries.
    if (!summary.invalidSpeakers) {
      for (const [email, ours] of Object.entries(managed)) {
        if (desired.has(email)) continue;
        if (io.expired()) { await checkpoint({ status: 'pending' }); return; }
        const person = live.get(email);
        if (ours.owned && person && person.id === ours.id) {
          await fence();
          await io.remove(ours.id);
          summary.removed++;
        }
        delete managed[email];
        await checkpoint({});
      }
    }
    await fence();
    await checkpoint({
      status: summary.invalidSpeakers || summary.uncertain ? 'attention' : 'completed',
      error: summary.invalidSpeakers ? 'Some selected speakers are missing a name or valid email, or no longer exist. Existing panelists were retained.'
        : summary.uncertain ? 'A previous Zoom response was interrupted. The panelists exist; ownership needs review before automatic removal.' : null,
    });
  } catch (error) {
    await checkpoint({ status: 'pending', error: error.message });
  }
}
