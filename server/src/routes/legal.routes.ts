import { Router, Request, Response } from 'express';
import { LEGAL_UPDATED, legalContact } from '../config/legal';

/**
 * Public legal pages: /privacy, /terms and /delete-account. Google Play needs a public privacy
 * policy link and a web page explaining how to delete an account; the app links to these too.
 */
const router = Router();

export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

function contactLine() {
    const { email } = legalContact();
    const inApp = 'in the app: <b>Messages → Pointer Customer Support</b>';
    return email
        ? `email <a href="mailto:${esc(email)}">${esc(email)}</a>, or message us ${inApp}`
        : `message us ${inApp}`;
}

export function page(title: string, body: string) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Pointer</title>
<style>
:root { --bg:#FBF9F5; --fg:#1C1812; --muted:#6B6254; --line:#E7E0D3; --gold:#8A6526; --card:#FFFFFF; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg:#15120D; --fg:#F2ECE1; --muted:#B3A893; --line:#3A3226; --gold:#D6AE62; --card:#1F1A13; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
main { max-width: 760px; margin: 0 auto; padding: 32px 16px 64px; }
.brand { font-weight: 900; letter-spacing: .14em; color: var(--gold); font-size: 14px; text-decoration: none; }
h1 { font-size: 30px; line-height: 1.2; margin: 12px 0 4px; }
h2 { font-size: 19px; margin: 32px 0 8px; }
h3 { font-size: 16px; margin: 20px 0 6px; }
p, li { max-width: 68ch; }
ul { padding-left: 20px; }
li { margin: 4px 0; }
a { color: var(--gold); }
.muted { color: var(--muted); font-size: 14px; }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; margin: 16px 0; }
nav { display:flex; flex-wrap:wrap; gap: 6px 18px; margin-top: 40px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 14px; }
</style>
</head>
<body><main>
<a class="brand" href="/privacy">POINTER</a>
${body}
<nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="/delete-account">Delete your account</a></nav>
</main></body></html>`;
}

function privacyHtml() {
    const { name } = legalContact();
    return page('Privacy Policy', `
<h1>Privacy Policy</h1>
<p class="muted">Last updated ${LEGAL_UPDATED}</p>

<p>Pointer is a mobile marketplace that helps people find, message, call, review and buy from nearby businesses, and find homes, spaces and events. This policy explains what information Pointer collects, why, who can see it, and the choices you have. Pointer is operated by ${esc(name)} ("we", "us"). We follow the Nigeria Data Protection Act 2023.</p>

<h2>1. Information we collect</h2>
<h3>Information you give us</h3>
<ul>
<li><b>Account:</b> your name, email address, optional phone number, whether you are a customer or a vendor, your @username, and your date of birth (to check you are old enough and whether you need a parent's or guardian's consent; it is never shown to anyone). Passwords are handled by Google Firebase Authentication; we never see them. If you sign in with Google we receive your name, email address and profile photo from Google.</li>
<li><b>Profile and business details:</b> profile photo, business name, category, description, opening hours, logo and banner, social links and, for vendors, the shop address and map location you choose to show.</li>
<li><b>Identity verification:</b> the identity and business documents you upload to get the verified badge. These are stored privately and only Pointer administrators can view them.</li>
<li><b>Content:</b> posts, photos, videos, comments and replies, reviews, product listings, homes and spaces listings, communities and events you create.</li>
<li><b>Messages and orders:</b> chat messages, the photos and files you send, and order details (items, quantity, delivery address, phone number, notes) you send to a vendor.</li>
<li><b>Event registrations:</b> the name, contact details and answers you give when you register for an event, your ticket, and when it was scanned at the door.</li>
<li><b>Reports and blocks:</b> reports you make about content or people, and the people you block.</li>
</ul>
<h3>Information collected when you use Pointer</h3>
<ul>
<li><b>Calls:</b> voice and video calls travel directly between the two phones, or through an encrypted relay when a direct route isn't possible. Calls are not recorded. We keep a call record (who called whom, when, how long, and whether it was answered) to show your call history.</li>
<li><b>Location:</b> if you allow it, your phone's location is used to sort vendors, listings and events by distance. It is sent with that search and is not saved to your account. A vendor's shop location is saved only when the vendor sets it.</li>
<li><b>Photos, camera and microphone:</b> Pointer only receives the photos and videos you choose with your phone's photo picker, or take with the camera inside the app. The camera is also used to scan event tickets, and the microphone for calls and videos. Pointer does not read your photo gallery or contacts.</li>
<li><b>Device and technical data:</b> a push notification token so we can send you notifications; crash reports (device model, operating system, app version and what the app was doing) so we can fix errors; and server logs with IP addresses, used for security and to stop abuse.</li>
</ul>

<h2>2. How we use your information</h2>
<ul>
<li>To run Pointer: create your account, show your profile and content, deliver messages, calls, orders and notifications, and register you for events.</li>
<li>To verify vendors and show the verified badge.</li>
<li>To keep Pointer safe: review reports, remove content that breaks our <a href="/terms">Terms</a>, suspend accounts, and prevent fraud, spam and abuse.</li>
<li>To fix crashes and improve the app.</li>
<li>To meet legal obligations and respond to lawful requests from authorities.</li>
</ul>
<p>We do not sell your personal information, we do not show third-party adverts, and we do not use your information to track you across other apps or websites.</p>

<h2>3. What other people can see</h2>
<ul>
<li><b>Public:</b> your name, @username, profile photo, business details, posts, comments, reviews, listings, communities and events you organise. A vendor's business phone number and chosen shop location are public, so customers can call and find the business.</li>
<li><b>Private:</b> your email address, a customer's phone number, identity documents, and blocked-user lists. Only you and Pointer administrators can see them.</li>
<li><b>Messages and calls:</b> only the people in the conversation.</li>
<li><b>Event registrations:</b> the organiser of that event and the door staff they choose can see your name, contact details, answers and check-in status.</li>
<li><b>Orders:</b> the vendor you order from sees the order details you send.</li>
</ul>

<h2>4. Service providers</h2>
<p>We use these companies to run Pointer. They process information only on our instructions:</p>
<ul>
<li><b>Google Firebase</b> (Google Cloud): sign-in, database, file storage and push notifications.</li>
<li><b>Render</b>: the servers that run Pointer.</li>
<li><b>Cloudflare</b>: the relay that connects calls when a direct connection isn't possible.</li>
<li><b>Sentry</b>: crash reports.</li>
<li><b>MapTiler</b>: map images (it receives the map area being viewed and your IP address).</li>
<li><b>Expo</b>: delivering app updates.</li>
<li><b>Resend</b>: sending emails, such as consent requests to a parent or guardian (only when used).</li>
</ul>
<p>These providers may store information on servers outside Nigeria, including in the European Union and the United States. We use providers that protect information with industry-standard security and contractual safeguards.</p>

<h2>5. How long we keep information</h2>
<ul>
<li>We keep your information while your account is open.</li>
<li>Homes and spaces listings expire after 30 days unless renewed.</li>
<li>When you delete your account, we delete your profile, store, posts, comments, reviews, listings, conversations and messages, favourites, cart, notifications, event registrations, communities you run and uploaded files, then your login. See <a href="/delete-account">Delete your account</a>.</li>
<li>We keep, without your name, reports you made, because they are part of safety records. A call record may remain in the other person's call history.</li>
<li>Deleted information can remain in secure backups for a limited time until those backups are replaced, and we may keep information longer where the law requires it or to deal with fraud or a legal claim.</li>
</ul>

<h2>6. Your rights</h2>
<p>Under the Nigeria Data Protection Act you can ask to see the information we hold about you, correct it, delete it, receive a copy, object to or restrict how we use it, and withdraw consent. You can change most information yourself in the app, and delete your account in <b>Settings</b>. For anything else, ${contactLine()}. We reply within 30 days. You can also complain to the Nigeria Data Protection Commission.</p>

<h2>7. Security</h2>
<p>Information is encrypted in transit, identity documents are stored privately, uploads use one-time links, and access to data is limited to what each person needs. No system is perfectly secure, so please use a strong password and keep it private.</p>

<h2>8. Children and teenagers</h2>
<p>Pointer is for people aged 13 and over. We do not knowingly allow anyone under 13 to create an account; if you believe a child under 13 has one, contact us and we will delete it.</p>
<p>People aged 13 to 17 can browse, post and take part in events. Before they can send messages, make or receive calls, or use location features such as directions to businesses, a parent or legal guardian must agree. The teenager chooses how to ask: the parent or guardian approves in their own Pointer account, or opens a link we email to them. We record who agreed, how, and when. A parent or guardian can withdraw consent at any time in the app (Settings) or by contacting us, and can ask us to see or delete their child's information.</p>
<p>For people under 18, promotional notifications are off unless they turn them on, and we do not use their information for anything beyond running Pointer and keeping it safe.</p>

<h2>9. Changes to this policy</h2>
<p>If we change this policy in an important way, we will ask you to read and agree to the new version in the app. The date at the top shows the latest version.</p>

<h2>10. Contact</h2>
<p>For questions about privacy, ${contactLine()}.</p>
`);
}

function termsHtml() {
    const { name } = legalContact();
    return page('Terms of Service', `
<h1>Terms of Service</h1>
<p class="muted">Last updated ${LEGAL_UPDATED}</p>

<p>These terms are an agreement between you and ${esc(name)} ("Pointer", "we", "us") about your use of the Pointer app. By creating an account or using Pointer you agree to them and to our <a href="/privacy">Privacy Policy</a>. If you do not agree, please do not use Pointer.</p>

<h2>1. Who can use Pointer</h2>
<p>You must be at least 13 years old. If you are under 18, you confirm that a parent or legal guardian knows you use Pointer, and you need their consent (given in the app or by email) before you can message, call or use location features. Anyone under 18 should agree purchases with a vendor only with a parent's or guardian's knowledge. You must give your true date of birth. You may only have the accounts you need for yourself or a business you are allowed to represent.</p>

<h2>2. Your account</h2>
<ul>
<li>Give accurate information and keep it up to date. Do not pretend to be someone else or another business.</li>
<li>Keep your password private. You are responsible for what happens on your account.</li>
<li>Your @username must not mislead people or imitate Pointer, another person or a brand. Business name, category, phone number and profile photo can be changed once a month.</li>
</ul>

<h2>3. What Pointer is, and what it is not</h2>
<ul>
<li>Pointer connects customers with vendors, property listers and event organisers. We are not the seller, landlord, agent or organiser, and we are not a party to the deals you make.</li>
<li>Pointer does not take payment for goods or services between users. An order placed in Pointer is a message to the vendor; the vendor and customer agree the payment and delivery between themselves.</li>
<li>Vendors are responsible for their goods and services, prices, descriptions, delivery and any licence their business needs.</li>
<li>The verified badge means Pointer has checked the vendor's identity documents. It is not a guarantee of the vendor's goods, services or conduct.</li>
<li>Be careful: inspect goods and properties before paying, meet in safe places, and never send money to someone you have not confirmed. Report anything suspicious.</li>
</ul>

<h2>4. Vendors, listers and organisers</h2>
<ul>
<li>Only offer goods, services, properties and events that are lawful and that you have the right to offer.</li>
<li>Describe them honestly, with real photos, and honour the prices you show.</li>
<li>Property listings must be real, available, and listed by the owner or with the owner's permission.</li>
<li>Event organisers are responsible for running their event safely and for the information attendees share with them, which may only be used for that event. Events are checked by Pointer before they appear. If an event is cancelled, tell the people registered.</li>
</ul>

<h2>5. Things you must not do</h2>
<ul>
<li>Sell or promote illegal or dangerous items or services, including drugs, weapons, stolen or counterfeit goods, and sexual content or services.</li>
<li>Scam, mislead or defraud anyone, including fake listings, fake businesses or advance-fee requests.</li>
<li>Harass, threaten, bully or abuse anyone, or post hate speech or violent content.</li>
<li>Post fake reviews, or reviews of your own business.</li>
<li>Post content you do not have the right to share, or other people's private information.</li>
<li>Send spam, or misuse mentions, messages, calls or notifications.</li>
<li>Interfere with Pointer: hacking, scraping, automated access, getting round limits or bans, or spreading malware.</li>
</ul>

<h2>6. Your content</h2>
<p>You keep ownership of what you post. You give Pointer a non-exclusive, worldwide, royalty-free licence to store, display, adapt (for example resize or compress) and share your content within Pointer, so the service can work. This licence ends when you delete the content or your account, except where others have already shared it inside Pointer or we must keep it by law. You confirm you have the rights to everything you post.</p>

<h2>7. Safety and enforcement</h2>
<p>You can report content or people and block anyone. We may remove content, limit features, or suspend or close accounts that break these terms or put others at risk, and we may share information with authorities where the law requires. If you think we made a mistake, contact us.</p>

<h2>8. Calls and messages</h2>
<p>Pointer calls and messages are not a replacement for phone services and cannot be used to reach emergency services.</p>

<h2>9. Fees</h2>
<p>Pointer is currently free to use. If we introduce paid features, the price will be shown clearly before you buy, and in-app purchases will go through your app store where its rules require.</p>

<h2>10. No guarantees</h2>
<p>Pointer is provided "as is". We work to keep it running and safe, but we do not promise it will always be available or error-free, and we are not responsible for the goods, services, properties, events or behaviour of other users.</p>

<h2>11. Limit of liability</h2>
<p>To the fullest extent the law allows, Pointer is not liable for indirect or consequential losses, or for losses arising from deals between users. Nothing in these terms limits liability that cannot be limited by law.</p>

<h2>12. Ending your use</h2>
<p>You can stop using Pointer and delete your account at any time in <b>Settings</b>. Sections 6 (as it applies to content shared before deletion), 10, 11 and 13 continue after your account ends.</p>

<h2>13. Law</h2>
<p>These terms are governed by the laws of the Federal Republic of Nigeria, and the courts of Nigeria have jurisdiction.</p>

<h2>14. Changes</h2>
<p>If we change these terms in an important way, we will ask you to agree to the new version in the app before you continue.</p>

<h2>15. Contact</h2>
<p>For questions about these terms, ${contactLine()}.</p>
`);
}

function deleteAccountHtml() {
    return page('Delete your account', `
<h1>Delete your Pointer account</h1>
<p class="muted">Last updated ${LEGAL_UPDATED}</p>

<div class="box">
<p><b>In the app:</b> open Pointer, go to <b>Profile → Settings → Delete Account</b>, and confirm. Your account is deleted straight away.</p>
</div>

<h2>What is deleted</h2>
<p>Your profile and store, posts, comments, reviews, listings, conversations and messages, favourites, cart, notifications, event registrations and tickets, communities you run, uploaded photos, videos and documents, and finally your login.</p>

<h2>What is kept</h2>
<ul>
<li>Reports you made, without your name, as safety records.</li>
<li>A call record may remain in the other person's call history.</li>
<li>Copies in secure backups for a limited time until the backups are replaced, and anything the law requires us to keep.</li>
</ul>

<h2>Can't open the app?</h2>
<p>To ask us to delete your account, ${contactLine()}. Send the request from the email address on the account (or include your @username). We delete the account within 30 days and confirm when it is done.</p>

<p>See the <a href="/privacy">Privacy Policy</a> for more about how we handle your information.</p>
`);
}

const send = (html: () => string) => (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.send(html());
};

router.get('/privacy', send(privacyHtml));
router.get('/privacy-policy', send(privacyHtml));
router.get('/terms', send(termsHtml));
router.get('/delete-account', send(deleteAccountHtml));

export default router;
