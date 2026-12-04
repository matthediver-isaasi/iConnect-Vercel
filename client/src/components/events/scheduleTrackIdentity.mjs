// Existing public callers use names. Scoped callers may supply canonical keys
// without turning duplicate names (or joined multi-track labels) into identity.
export const scheduleTrackKeys = session => session.track_keys
  ?? session.track_names ?? (session.track_name ? [session.track_name] : []);
export const scheduleTrackKey = track => track.schedule_key ?? track.name;
export const scheduleTrackLabel = (key, tracks = []) =>
  tracks.find(track => scheduleTrackKey(track) === key)?.name || key;
