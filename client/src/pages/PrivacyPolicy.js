import { Link } from 'react-router-dom';
import usePageMeta from '../hooks/usePageMeta';

export const SUPPORT_EMAIL = 'support@campuscash.in';

export default function PrivacyPolicy() {
  usePageMeta({
    title: 'Privacy Policy | CampusCash',
    description: 'What personal data CampusCash collects from students, colleges and brands, how it is used, what is stored in your browser, and your rights under India’s DPDP Act.',
  });

  return (
    <article className="band legal">
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated: 21 December 2026</p>
      <p>
        CampusCash connects students, colleges, brands and campus partners in Uttar Pradesh and across India.
        This page explains what we collect, why, and the choices you have. We handle personal data with the
        Digital Personal Data Protection Act, 2023 (DPDP Act) in mind.
      </p>

      <section aria-labelledby="p-collect">
        <h2 id="p-collect">Data we collect</h2>
        <ul>
          <li><strong>Account details:</strong> your name, email address, optional mobile number and a hashed password. We never store your password in readable form.</li>
          <li><strong>Profile details:</strong> for students, your city, education, academic interests and creator information such as social media handles and follower count. For colleges and brands, your organisation details.</li>
          <li><strong>Activity you create:</strong> admission applications, campaign applications, the messages and pitches you write, and the content links you submit.</li>
          <li><strong>Wallet ledger:</strong> credits recorded when a brand approves your content, with the campaign, amount and date.</li>
          <li><strong>Technical data:</strong> standard request data such as your IP address and browser type, kept in server logs for security and troubleshooting.</li>
        </ul>
      </section>

      <section aria-labelledby="p-use">
        <h2 id="p-use">How we use it</h2>
        <ul>
          <li>To create your account, verify your email and keep you signed in.</li>
          <li>To show you admissions and campaigns and to process what you apply for.</li>
          <li>To record approved payouts in your wallet.</li>
          <li>To send emails you need, such as verification and sign-in links.</li>
          <li>To keep the service safe, investigate misuse and meet legal obligations.</li>
        </ul>
        <p>We do not sell your personal data.</p>
      </section>

      <section aria-labelledby="p-share">
        <h2 id="p-share">Who can see your data</h2>
        <ul>
          <li>A college you apply to sees your name, email, mobile number, city, education and message.</li>
          <li>A brand you apply to sees your name, city, social handles, follower count, pitch and submitted content link.</li>
          <li>Admission posts and campaigns, including college and brand names, are public.</li>
          <li>CampusCash administrators can see account contact details, edit accounts and listings, and suspend accounts.</li>
          <li>Service providers that help us run CampusCash, such as hosting, the database and email delivery, process data on our behalf.</li>
          <li>Google Fonts loads the fonts used on this site, so Google receives standard request data such as your IP address.</li>
        </ul>
      </section>

      <section aria-labelledby="p-storage">
        <h2 id="p-storage">Cookies and local storage</h2>
        <p>CampusCash does not use advertising or analytics cookies. Your browser’s local storage holds:</p>
        <ul>
          <li>your sign-in token, so you stay signed in;</li>
          <li>your light or dark theme choice;</li>
          <li>your answer to the cookie notice (<code>campuscash_cookie_consent</code>).</li>
        </ul>
        <p>These are essential to the features you use. Clearing your browser data removes them, and you will need to sign in again.</p>
      </section>

      <section aria-labelledby="p-rights">
        <h2 id="p-rights">Your rights</h2>
        <p>Under the DPDP Act you can ask us to:</p>
        <ul>
          <li>tell you what personal data we hold about you and how it is used;</li>
          <li>correct inaccurate or incomplete data;</li>
          <li>erase data we no longer need to keep;</li>
          <li>address a grievance, and nominate someone to exercise these rights for you.</li>
        </ul>
        <p>
          The app does not yet let you edit your profile or delete your account yourself. Email us and we will
          handle the request. If you are not satisfied with our reply, you can complain to the Data Protection
          Board of India.
        </p>
      </section>

      <section aria-labelledby="p-retention">
        <h2 id="p-retention">Keeping and protecting data</h2>
        <p>
          We keep data while your account is active and for as long as needed for the purposes above, including
          wallet records and legal or dispute needs. We use access controls, hashed passwords and encrypted
          connections, but no online service can promise perfect security.
        </p>
      </section>

      <section aria-labelledby="p-children">
        <h2 id="p-children">Young users</h2>
        <p>
          Many students join before turning 18. If you are under 18, use CampusCash with the knowledge and consent of a
          parent or guardian. A parent or guardian can contact us about a minor’s data.
        </p>
      </section>

      <section aria-labelledby="p-contact">
        <h2 id="p-contact">Contact us</h2>
        <p>
          Questions, requests or complaints about your data: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          We may update this policy. The date above shows the latest version, and our <Link to="/terms">Terms of Service</Link> apply
          alongside it.
        </p>
      </section>
    </article>
  );
}
