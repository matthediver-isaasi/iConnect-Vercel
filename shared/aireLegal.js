/**
 * iConnect Aire's privacy policy and terms of use. A draft written from what the
 * server side does; have the owner approve any change of substance.
 * A block is a paragraph (string) or a list (array of strings).
 */
import { ISAASI_ADDRESS, ISAASI_PHONE } from './aireSupport.js';
import { ENQUIRY_EMAIL } from './salesSite.js';

export const AIRE_PRIVACY_PATH = '/aire/privacy';
export const AIRE_TERMS_PATH = '/aire/terms';
export const AIRE_LEGAL_UPDATED = '30 December 2026';

const CONTACT = `You can contact us at ${ENQUIRY_EMAIL}, on ${ISAASI_PHONE}, or by post at ${ISAASI_ADDRESS}.`;

export const AIRE_PRIVACY = {
  path: AIRE_PRIVACY_PATH,
  title: 'iConnect Aire Privacy Policy',
  description: 'How the iConnect Aire mobile app handles personal information.',
  sections: [
    ['Who we are', [
      'iConnect Aire is the mobile app for organisations that use the iConnect membership and engagement platform. It is provided by isaasi Ltd, registered in the United Kingdom under company number 16286861.',
      CONTACT,
    ]],
    ['Who is responsible for your information', [
      'Your membership organisation decides what information it holds about you and why, and what you can see and do in the app. It is the controller of that information, and we process it on its instructions.',
      'isaasi is the controller of information we use for our own purposes: technical support requests, and the records needed to keep the service secure and working.',
      'Your organisation may have its own privacy notice, which also applies to you.',
    ]],
    ['What information the app handles', [
      'What applies to you depends on which features your organisation uses and what you choose to do.',
      [
        'Sign-in details: your email address and password, and records of sign-ins and failed attempts.',
        'Membership and profile: your name, contact details, organisation, role, membership, profile photograph and other details your organisation keeps.',
        'Events: registrations, tickets, QR codes, agenda choices, session attendance, check-in times and badge details.',
        'Community and messages: directory entries, member groups, forum posts, event chat messages, inbox messages and announcements.',
        'Learning: course enrolments, progress, video viewing progress, assessment answers, files you submit, results and certificates.',
        'Surveys: the answers you submit.',
        'Payments: what you bought, the amount and payment status. Card details go directly to the payment provider and are not stored by us.',
        'Your device: a notification identifier and your notification choices if you allow notifications, and technical information such as IP address and app requests.',
        'Content reports: if you report a post or message, that content, your reason and comments, and your name are emailed to our team.',
        'Support: your name, email address, organisation, device type, app version, your description of the problem and any screenshot you send.',
      ],
    ]],
    ['Camera and notifications', [
      'Staff who use the Check-In Desk are asked for camera access to scan QR codes. Camera images are used to read the code and are not uploaded or stored by the check-in service.',
      'Notifications are optional. You can turn them off in the app or in your device settings.',
      'We do not use the app for advertising, we do not sell personal information, and we do not track you across other companies’ apps or websites.',
    ]],
    ['Why we use it', [
      [
        'To sign you in and provide the features your organisation offers: to perform the contract with you or your organisation.',
        'To run memberships, events, learning and communications: the lawful basis chosen by your organisation, such as contract or legitimate interests.',
        'To send notifications: your permission, which you can withdraw at any time.',
        'To keep the service secure, prevent misuse, fix faults and answer support requests: our legitimate interests.',
        'To keep records the law requires: legal obligation.',
      ],
    ]],
    ['Who can see it and who we share it with', [
      'Your organisation’s authorised staff can see the information they need to run your membership and events. Other members and delegates may see what you post, and your directory or chat profile, according to your organisation’s settings.',
      'We use service providers to run the app:',
      [
        'Vercel (server functions in the United States) and Supabase (database and file storage in Germany).',
        'Stripe for card payments.',
        'OpenAI to check posts and messages automatically for offensive content.',
        'Apple and Google to deliver notifications and distribute the app.',
        'Mux for hosted video.',
        'Email delivery providers.',
      ],
      'Your organisation may connect other services, such as online meetings or accounting software. We may also disclose information where the law requires it.',
    ]],
    ['International transfers', [
      'Some providers process information outside the United Kingdom, including in the United States. Where they do, we rely on safeguards permitted by UK data protection law, such as adequacy regulations or approved contract terms.',
    ]],
    ['How long it is kept', [
      'Membership, event, learning and message records are kept according to your organisation’s instructions. A sign-in to the app lasts up to seven days. Sign-in and security records have no fixed deletion period and are not currently deleted automatically. Server logs are kept according to our hosting providers’ retention periods. Support requests are kept for as long as needed to deal with them and any follow-up.',
    ]],
    ['Deleting your account or information', [
      'Your membership account belongs to your organisation, so ask it to delete your account or personal information.',
      `If you cannot reach your organisation, email ${ENQUIRY_EMAIL} and we will pass your request to it and help it respond.`,
      'Removing the app from your device does not delete your account. Some records may need to be kept where the law requires it.',
    ]],
    ['Your rights', [
      'Under UK data protection law you can ask to see your information, have it corrected or deleted, restrict or object to its use, receive a copy to take elsewhere, and withdraw consent. Contact your organisation first for information it controls.',
      'You can also complain to the Information Commissioner’s Office at ico.org.uk/make-a-complaint.',
    ]],
    ['Children', ['iConnect Aire is intended for members, delegates and staff of organisations. It is not directed at children under 13.']],
    ['Changes to this policy', ['We will publish any changes on this page and update the date above.']],
  ],
};

export const AIRE_TERMS = {
  path: AIRE_TERMS_PATH,
  title: 'iConnect Aire Terms and Conditions',
  description: 'The terms for using the iConnect Aire mobile app.',
  sections: [
    ['About these terms', [
      'These terms apply when you use the iConnect Aire mobile app, provided by isaasi Ltd, registered in the United Kingdom under company number 16286861. By using the app you agree to them. If you do not agree, do not use the app.',
      CONTACT,
    ]],
    ['Your organisation', [
      'iConnect Aire gives you access to services run by your membership organisation. Your organisation decides who may sign in, which features and content are available, and the terms of your membership, events and courses. Those terms apply alongside these.',
      'Questions about membership, fees, bookings, refunds or content should go to your organisation.',
    ]],
    ['Your account', [
      'Keep your sign-in details secret and use only your own account. Tell your organisation promptly if you think someone else has used it. Your organisation or we may suspend access to protect the service or other people, or if these terms are broken.',
    ]],
    ['Acceptable use', [
      'You must not:',
      [
        'post or send anything unlawful, abusive, threatening, hateful, harassing, sexually explicit, misleading or infringing;',
        'use directories or messages to send spam or to collect other people’s details;',
        'share tickets or QR codes in breach of your organisation’s rules;',
        'access information or accounts you are not authorised to use, or interfere with, copy or reverse engineer the app, except where the law allows it.',
      ],
      `You can block another member from messaging you through your connections. To report objectionable content or behaviour, tell your organisation or email ${ENQUIRY_EMAIL}. We do not tolerate objectionable content or abusive users: content may be removed and access withdrawn.`,
    ]],
    ['Your content', [
      'You keep ownership of what you post. You give your organisation and us permission to store, display and process it so that the app can work. You are responsible for having the right to share it.',
    ]],
    ['Payments', [
      'Where the app lets you pay for an event or course, you are buying from your organisation on the terms shown when you pay, including its cancellation and refund terms. Payments are processed by a third-party payment provider.',
    ]],
    ['Availability and changes', [
      'We work to keep the app available and secure, but it may sometimes be interrupted, and features may change. You need a compatible device and an internet connection, and your network provider may charge for data.',
    ]],
    ['Ownership', [
      'The app and its software belong to isaasi Ltd or its licensors. You have a personal, non-transferable right to use it on devices you own or control, for its intended purpose. Organisation names, logos and content belong to their owners.',
    ]],
    ['Our responsibility', [
      'We will provide the app with reasonable care and skill. We are not responsible for content published by organisations or other users, or for losses that were not a foreseeable result of our breaking these terms. If you use the app for business purposes, we are not liable for loss of profit, business or data to the extent the law allows us to exclude it.',
      'Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot lawfully be limited, or affects your statutory rights as a consumer.',
    ]],
    ['App stores', [
      'These terms are between you and isaasi Ltd, not Apple or Google, and their store terms also apply. If you downloaded the app from Apple’s App Store:',
      [
        'your licence is limited to Apple devices you own or control, as permitted by the App Store Terms of Service;',
        'isaasi, not Apple, is responsible for the app, its maintenance and support, and any claim about it, including product liability, legal compliance and intellectual property claims;',
        'Apple has no duty to provide maintenance or support. If the app fails to meet any warranty that applies, you may tell Apple, which may refund any price paid for the app; Apple has no other warranty obligation;',
        'you confirm that you are not in a country subject to a United States government embargo or on a United States government list of prohibited or restricted parties;',
        'Apple and its subsidiaries are third-party beneficiaries of these terms and may enforce them.',
      ],
    ]],
    ['Privacy', ['Our iConnect Aire Privacy Policy explains how personal information is handled.']],
    ['Changes and law', [
      'We may update these terms, and will publish changes on this page with a new date. They are governed by the law of England and Wales, and its courts have jurisdiction. If you are a consumer living elsewhere in the United Kingdom, you may also use your local courts and keep the protections of your local law.',
    ]],
  ],
};
