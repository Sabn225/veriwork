// THE ONE PLACE TO CONNECT AN EMAIL SERVICE.
// Out of the box nothing is emailed. With the console mailer (default in development) the message is printed in the server
// terminal so you can copy the code or link. For real users, replace the marked branch with a call to your provider
// (Amazon SES, Resend, SendGrid, Postmark or your SMTP server) and set AUTH_MAILER to its name.
import { mailerMode } from './config.js';
import { ApiError } from './errors.js';

export async function sendMail({ to, subject, text }) {
  const mode = mailerMode();
  if (mode === 'console') {
    console.log(`\n──── email (console mailer, nothing was sent) ────\nTo: ${to}\nSubject: ${subject}\n${text}\n──────────────────────────────────────────────────\n`);
    return;
  }
  // if (mode === 'your-provider') { await yourProvider.send({ to, subject, text }); return; }
  throw new ApiError('MAIL_UNAVAILABLE', 503, `no mail transport for AUTH_MAILER="${mode}"`);
}
