import { Link } from 'react-router-dom';
import usePageMeta from '../hooks/usePageMeta';
import { SUPPORT_EMAIL } from './PrivacyPolicy';

export default function Terms() {
  usePageMeta({
    title: 'Terms of Service | CampusCash',
    description: 'The rules for using CampusCash: eligibility, admission benefit disclaimers, ASCI paid-collaboration disclosure, prohibited conduct, and wallet and payout terms.',
  });

  return (
    <article className="band legal">
      <h1>Terms of Service</h1>
      <p className="muted">Last updated: 21 December 2026</p>
      <p>
        By creating an account or using CampusCash you agree to these terms. If you do not agree, please do not use
        the service.
      </p>

      <section aria-labelledby="t-eligibility">
        <h2 id="t-eligibility">Eligibility and accounts</h2>
        <ul>
          <li>You must be 18 or older, or use CampusCash with the consent and supervision of a parent or guardian.</li>
          <li>Accounts are for students, colleges, brands or campus partners. Choose the type that matches who you are.</li>
          <li>Give accurate information and keep your password and sign-in links private. You are responsible for activity on your account.</li>
          <li>You must verify your email before you can sign in.</li>
          <li>The Verified badge means CampusCash has reviewed the organisation’s details. It is not a guarantee of quality, results or compliance. Confirm details with the college or brand yourself.</li>
          <li>We can suspend or remove accounts and listings that break these terms or put others at risk.</li>
        </ul>
      </section>

      <section aria-labelledby="t-benefits">
        <h2 id="t-benefits">Admission benefits</h2>
        <ul>
          <li>Each admission post shows its benefit amount in ₹ and its terms. The amount can be ₹0.</li>
          <li>The college offers and provides the benefit. CampusCash does not pay it and it is not credited to your CampusCash wallet.</li>
          <li>A benefit is not a guaranteed admission and is not a government scholarship, unless the post’s terms say so and the law allows it.</li>
          <li>The amount and terms shown when you apply are saved with your application.</li>
          <li>Colleges decide admissions. Check fees, eligibility and terms with the college before you pay anything.</li>
        </ul>
      </section>

      <section aria-labelledby="t-asci">
        <h2 id="t-asci">Paid collaborations and ASCI disclosure</h2>
        <ul>
          <li>Every paid campaign requires a clear disclosure on your content: <strong>#Ad</strong> or <strong>#PaidPartnership</strong>, as the campaign specifies.</li>
          <li>Creators must follow the Advertising Standards Council of India (ASCI) influencer guidelines on wording, placement and duration. Brands must not ask creators to hide the disclosure.</li>
          <li>You confirm that your content shows the disclosure before you submit it. CampusCash does not certify content as compliant.</li>
        </ul>
      </section>

      <section aria-labelledby="t-conduct">
        <h2 id="t-conduct">Prohibited conduct</h2>
        <ul>
          <li>Buying or faking followers, views, likes or engagement, or reporting inflated numbers.</li>
          <li>Posting or writing fake, paid-for or misleading reviews, testimonials or listings.</li>
          <li>Pretending to be another person, college or brand, or creating duplicate accounts to claim payouts twice.</li>
          <li>Submitting content you do not own, that infringes others’ rights, or that is unlawful, hateful or misleading.</li>
          <li>Posting fake admission openings or charging students for a benefit that is not provided.</li>
          <li>Scraping, attacking or interfering with the service.</li>
        </ul>
        <p>Breaking these rules can lead to rejected submissions, withheld payouts, and suspension.</p>
      </section>

      <section aria-labelledby="t-wallet">
        <h2 id="t-wallet">Wallet and payouts</h2>
        <ul>
          <li>When a brand approves your content, the campaign payout is recorded as a credit in your CampusCash wallet.</li>
          <li>The wallet is a record of approved earnings. Bank and UPI withdrawals are not available yet, and we will announce them before they start.</li>
          <li>Brands decide whether to approve, request changes or reject content, within the campaign brief and deadline.</li>
          <li>We may reverse a credit made by mistake or obtained through prohibited conduct.</li>
          <li>You are responsible for any taxes that apply to your earnings.</li>
        </ul>
      </section>

      <section aria-labelledby="t-liability">
        <h2 id="t-liability">Our role and liability</h2>
        <p>
          CampusCash is a platform that connects students, colleges and brands. We are not a party to the
          arrangements between them. We provide the service as is, and to the extent the law allows we are not
          liable for losses from a college’s or brand’s decisions or from interruptions to the service. Nothing here limits rights
          you have under Indian consumer law.
        </p>
      </section>

      <section aria-labelledby="t-contact">
        <h2 id="t-contact">Changes and contact</h2>
        <p>
          We may update these terms and will change the date above when we do. Continuing to use CampusCash after a change
          means you accept it. See our <Link to="/privacy">Privacy Policy</Link> for how we handle your data. Questions: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </section>
    </article>
  );
}
