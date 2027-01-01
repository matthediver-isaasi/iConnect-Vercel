/**
 * The email a free-trial prospect receives from signup-start. Self-contained and
 * free of side effects, so it can be rendered and previewed without sending.
 */

export const TRIAL_VERIFICATION_SUBJECT = 'Verify your email to start your iConnect free trial';
export const TRIAL_VERIFICATION_PREHEADER = 'Confirm your email address and finish setting up your new workspace.';

const FONT = 'font-family:Inter,system-ui,Avenir,Helvetica,Arial,sans-serif;';
const WRAP = 'overflow-wrap:anywhere;word-break:break-word;';
const LOGO_URL = 'https://www.isaasi.co.uk/iconnect-logo.png';
const SITE_URL = 'https://www.isaasi.co.uk/';

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function expiryLabel(ttlMs) {
  const minutes = Math.round(ttlMs / 60000);
  const [count, unit] = minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function renderHtml({ greeting, workspaceName, workspaceHostname, verifyUrl, expires }) {
  const href = escapeHtml(verifyUrl);
  const body = `${FONT}font-size:16px;line-height:25px;color:#334155;`;
  return `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${TRIAL_VERIFICATION_SUBJECT}</title>
  <style>
    body { margin:0!important; padding:0!important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
    table { border-collapse:separate; mso-table-lspace:0pt; mso-table-rspace:0pt; }
    a { color:#d1007d; }
    @media only screen and (max-width:620px) {
      .outer { padding:18px 12px!important; }
      .inner { padding-left:24px!important;padding-right:24px!important; }
      .headline { font-size:29px!important;line-height:35px!important; }
      .cta-table { width:100%!important; }
      .cta-link { display:block!important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;${FONT}color:#0f172a;">
  <div style="display:none;font-size:1px;color:#f5f5f5;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${TRIAL_VERIFICATION_PREHEADER}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f5f5;">
    <tr>
      <td class="outer" align="center" style="padding:42px 20px 34px;">
        <!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;table-layout:fixed;text-align:left;">
          <tr>
            <td class="inner" bgcolor="#0d0b10" style="background:#0d0b10;border-radius:14px 14px 0 0;padding:26px 40px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td width="38" valign="middle" style="padding-right:10px;"><img src="${LOGO_URL}" alt="" width="38" height="38" style="display:block;border:0;width:38px;height:38px;"></td>
                        <td valign="middle" style="${FONT}font-size:26px;line-height:36px;font-weight:bold;letter-spacing:-0.8px;color:#ffffff;">iConnect</td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="padding-left:10px;white-space:nowrap;${FONT}font-size:12px;line-height:18px;font-weight:bold;color:#ffffff;">FREE TRIAL</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="inner" bgcolor="#ffffff" style="background:#ffffff;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;padding:38px 40px 32px;">
              <p style="${FONT}font-size:13px;font-weight:bold;line-height:19px;color:#d1007d;margin:0 0 12px;">WELCOME TO ICONNECT</p>
              <h1 class="headline" style="${FONT}font-size:32px;line-height:40px;letter-spacing:-1px;font-weight:bold;color:#0f172a;margin:0 0 24px;">Let's get your workspace ready.</h1>
              <p style="${body}${WRAP}margin:0 0 15px;">${escapeHtml(greeting)}</p>
              <p style="${body}margin:0 0 24px;">Thanks for choosing iConnect. You're just one step away from exploring your new workspace.</p>
              <p style="${body}margin:0 0 25px;">Please verify your email address to finish setting up your free trial.</p>
              <table class="cta-table" role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0;">
                <tr>
                  <td bgcolor="#d1007d" align="center" style="background:#d1007d;border-radius:8px;mso-padding-alt:17px 24px;">
                    <a class="cta-link" href="${href}" style="display:inline-block;padding:17px 24px;${FONT}font-weight:bold;color:#ffffff;font-size:16px;text-decoration:none;line-height:22px;border-radius:8px;mso-padding-alt:0;">Verify my email &amp; create my workspace</a>
                  </td>
                </tr>
              </table>
              <p style="${FONT}font-size:13px;line-height:20px;color:#475569;margin:12px 0 28px;">For your security, this link expires in ${expires}.</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;">
                <tr>
                  <td style="padding:19px 21px;">
                    <p style="${FONT}font-size:12px;font-weight:bold;line-height:18px;letter-spacing:0.4px;color:#475569;margin:0 0 7px;">YOUR NEW WORKSPACE</p>
                    <p style="${FONT}font-size:17px;line-height:24px;font-weight:bold;color:#0f172a;margin:0 0 3px;${WRAP}">${escapeHtml(workspaceName)}</p>
                    <p style="${FONT}font-size:13px;line-height:20px;color:#475569;margin:0;${WRAP}">${escapeHtml(workspaceHostname)}</p>
                  </td>
                </tr>
              </table>
              <p style="${FONT}font-size:15px;line-height:24px;color:#334155;margin:25px 0 0;">We look forward to welcoming you to iConnect.</p>
              <p style="${FONT}font-weight:bold;font-size:15px;line-height:24px;color:#0f172a;margin:8px 0 0;">The iConnect team</p>
            </td>
          </tr>
          <tr>
            <td class="inner" bgcolor="#f8fafc" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:0 0 14px 14px;padding:24px 40px;">
              <p style="${FONT}font-size:13px;line-height:20px;color:#475569;margin:0 0 8px;"><strong style="color:#334155;">Button not working?</strong> Copy and paste the link below into your browser.</p>
              <p style="${FONT}font-size:12px;line-height:19px;word-break:break-all;overflow-wrap:anywhere;margin:0 0 16px;"><a href="${href}" style="color:#d1007d;text-decoration:underline;">${href}</a></p>
              <p style="${FONT}font-size:13px;line-height:20px;color:#475569;margin:0;">If you didn't request an iConnect free trial, you can safely ignore this email.</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="text-align:center;padding:24px 14px 0;">
              <p style="${FONT}font-size:13px;line-height:20px;font-weight:bold;color:#334155;margin:0 0 4px;">iConnect by isaasi</p>
              <p style="${FONT}font-size:12px;line-height:20px;color:#475569;margin:0;"><a href="${SITE_URL}" style="color:#475569;text-decoration:underline;">www.isaasi.co.uk</a></p>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderText({ greeting, workspaceName, workspaceHostname, verifyUrl, expires }) {
  return `Welcome to iConnect

Let's get your workspace ready.

${greeting}

Thanks for choosing iConnect. You're just one step away from exploring your new workspace.

Please verify your email address to finish setting up your free trial:

${verifyUrl}

For your security, this link expires in ${expires}.

Your new workspace:
${workspaceName}
${workspaceHostname}

We look forward to welcoming you to iConnect.

The iConnect team

If you didn't request an iConnect free trial, you can safely ignore this email.

iConnect by isaasi
${SITE_URL}
`;
}

/** The complete sendEmail options, including how this message must be sent. */
export function buildTrialVerificationEmail({ to, firstName, workspaceName, slug, workspaceHostname, verifyUrl, ttlMs }) {
  const name = clean(firstName);
  const values = {
    greeting: name ? `Hi ${name},` : 'Hi there,',
    workspaceName: clean(workspaceName) || clean(slug),
    workspaceHostname,
    verifyUrl,
    expires: expiryLabel(ttlMs),
  };
  return {
    to,
    subject: TRIAL_VERIFICATION_SUBJECT,
    html: renderHtml(values),
    text: renderText(values),
    // Platform to prospective owner: there is no tenant yet.
    systemEmail: true,
    systemSenderName: 'iConnect',
    skipFooter: true,
    // The link is a one-time credential: no rewriting, no provider detail in logs.
    disableTracking: true,
    confidentialDiagnostics: true,
    // User-typed names must arrive exactly as typed.
    resolveTransactionalPreferences: false,
  };
}
