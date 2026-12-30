/** iConnect Aire's public support page: the App Store and Google Play support address. */
export const AIRE_SUPPORT_PATH = '/aire/support';
export const AIRE_SUPPORT_TITLE = 'iConnect Aire Support | isaasi';
export const AIRE_SUPPORT_DESCRIPTION = 'Get help with iConnect Aire, access frequently asked questions and contact our technical support team.';
export const AIRE_SUPPORT_INTRO = 'Need help using iConnect Aire? Find answers to common questions or get in touch with the appropriate support team.';

export const AIRE_MEMBERSHIP_HELP = [
  'For questions relating to your membership, account access, event registrations, tickets or the content available through iConnect Aire, please contact your membership organisation directly.',
  'Your organisation manages your membership account and determines which features and resources are available to you.',
];
export const AIRE_TECHNICAL_HELP = 'Experiencing a technical issue with iConnect Aire? Our team can help with application errors, connectivity issues and unexpected behaviour.';

export const AIRE_FAQS = [
  { q: 'What is iConnect Aire?', a: 'iConnect Aire is the companion mobile application for organisations using the iConnect membership and engagement platform.' },
  { q: 'How do I sign in?', a: 'Use your existing iConnect account credentials associated with your membership organisation.' },
  { q: 'I have forgotten my password. What should I do?', a: 'Use the password reset facility available through your organisation’s iConnect website or contact your organisation directly for assistance.' },
  { q: 'Why can’t I see my membership or event registration?', a: 'Ensure you are signed in using the account associated with your membership or event booking. Contact your organisation if the information is still unavailable.' },
  { q: 'Why are some features unavailable to me?', a: 'Available features depend on your organisation’s iConnect configuration and your individual access permissions.' },
  { q: 'How do I update the app?', a: 'Open the app’s original download link or visit the relevant app store’s updates section to check whether a newer version is available.' },
  { q: 'How do I request deletion of my account or personal data?', a: 'Contact your membership organisation for assistance with account deletion or personal data requests. Where an in-app account deletion facility is available, users may also initiate the process directly within the app.' },
];

/** As confirmed by the owner for the mobile app policy pages. */
export const ISAASI_ADDRESS = 'isaasi Ltd, 124–128 City Road, London, EC1V 2NX, United Kingdom';
export const ISAASI_PHONE = '+44 (0) 20 4572 4258';

export const DEVICE_TYPES = ['iPhone', 'iPad', 'Android', 'Other'];
export const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic'];
/** Sent as base64 in one request, which the host limits to 4.5 MB. */
export const SCREENSHOT_BYTES = 3 * 1024 * 1024;

const FIELDS = [
  ['fullName', 'your full name', 120, true],
  ['email', 'your email address', 200, true],
  ['organisation', 'your membership organisation', 200, true],
  ['deviceType', 'your device type', 20, true],
  ['appVersion', 'the app version', 50, false],
  ['description', 'a description of the issue', 3000, true],
];

/** Shared by the form and the server. Returns { values } or { errors }. */
export function readSupportRequest(input = {}) {
  const values = {};
  const errors = {};
  for (const [key, label, max, required] of FIELDS) {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    values[key] = value;
    if (required && !value) errors[key] = `Enter ${label}.`;
    else if (value.length > max) errors[key] = `Shorten ${label} to ${max} characters or fewer.`;
  }
  if (values.email && !errors.email && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(values.email)) errors.email = 'Enter a valid email address.';
  if (values.deviceType && !DEVICE_TYPES.includes(values.deviceType)) errors.deviceType = 'Choose your device type.';
  return Object.keys(errors).length ? { errors } : { values };
}
