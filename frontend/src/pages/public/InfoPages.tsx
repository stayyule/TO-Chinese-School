import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../../i18n'

/* Text copied verbatim from the legacy public pages (app/views/pages). */

function Page({ children }: { children: ReactNode }) {
  return (
    <main style={{ maxWidth: 760, margin: '4vh auto', padding: 16 }}>
      {children}
      <p>
        <Link to="/">{t('nav.home')}</Link>
      </p>
    </main>
  )
}

export function ContactPage() {
  return (
    <Page>
      <h3>Thousand Oaks Chinese School could be contacted through the following ways:</h3>
      <ul>
      <li>Web Site: <a href="http://www.to-cs.org">http://www.to-cs.org</a></li>
      <li>By Mail: P.O. Box 6775, Thousand Oaks, CA 91362</li>
      <li>Email:
      <ul>
      <li>
      Principal: <a href="mailto:tocs-principal@to-cs.org">tocs-principal@to-cs.org</a>
      </li>
      <li>
      Registration questions: <a href="mailto:registration@to-cs.org">registration@to-cs.org</a>
      </li>
      <li>
      Technical issues with web site: <a href="mailto:engineering@to-cs.org">engineering@to-cs.org</a>
      </li>
      <li>
      Privacy policy and concerns: <a href="mailto:privacy@to-cs.org">privacy@to-cs.org</a>
      </li>
      </ul>
      </li>
      </ul>
    </Page>
  )
}

export function PrivacyPage() {
  return (
    <Page>
      <h1>Privacy Policy - Thousand Oaks Chinese School</h1>
      <h3>What information do we collect?</h3>
      <p>
      We collect information from you when you register on our site or fill
      out a form.  When registering or making payment on our site, as appropriate,
      you may be asked to enter your name, email, address, phone number or other
      information.
      </p>
      <h3>What do we use your information for?</h3>
      <p>
      Any of the information we collect from you may be used in one of the following ways:
      </p>
      <ul>
      <li>To process registrations</li>
      <li>To communication with parents</li>
      </ul>
      <h3>How do we protect your information?</h3>
      <p>
      We implement a variety of security measures to maintain the safety of your
      personal information when you make payment, or enter, submit, or access your
      personal information.  All supplied information (including sensitive /
      credit card information) is transmitted via Secure Socket Layer (SSL)
      technology.  Credit card information is encrypted in our Payment Gateway
      providers database, only to be accessible by those authorized with special
      access rights to such systems, and are required to keep the information
      confidential.
      </p>
      <p>
      After a payment transaction, your credit card information will not be
      stored on our servers.
      </p>
      <h3>Do we disclose any information to outside parties?</h3>
      <p>
      Your information will not be sold, exchanged, transferred, or given to
      any other company for any reason whatsoever, other than for the express
      purpose of delivering the service requested.  We may release your
      information when we believe release is appropriate to comply with the
      law, enforce our site policies, or protect ours or others' rights, property,
      or safety.
      </p>
      <h3>Your Consent</h3>
      <p>
      By using our site, you consent to our privacy policy.
      </p>
      <h3>Changes to our Privacy Policy</h3>
      <p>
      If we decide to change our privacy policy, we will post these changes on
      this page.
      </p>
      <h3>Contacting Us</h3>
      <p>
      If there are any questions regarding this privacy policy, you may contact
      us using the information below:
      </p>
      <ul>
      <li>Web Site: <a href="http://www.to-cs.org">http://www.to-cs.org</a></li>
      <li>By Mail: P.O. Box 6775, Thousand Oaks, CA 91362</li>
      <li>Email: <a href="mailto:privacy@to-cs.org">privacy@to-cs.org</a></li>
      </ul>
    </Page>
  )
}

export function ConsentSamplePage() {
  return (
    <Page>
      <h3>Consent, Release, Indemnification and Assumption of Risk</h3>
      <p>
      I(we), the parent(s) of xxx request that our child/children,
      xxx, be permitted to participate in all activities of the Thousand
      Oaks Chinese School (“TOCS”) (“Activities”).
      </p>
      <p>
      We fully understand that participation in Activities presents an inherent risk of injury,
      serious bodily harm, or death to our child/children and to the undersigned.
      We have investigated the Activities to our full satisfaction and expressly assume
      all risks, including but not limited to injury, harm, or death.
      </p>
      <p>
      We represent that our child/children have no physical or mental conditions which
      would or should prevent them from participating in Activities, or that would increase
      the risk of possible injury, harm or death by participating in Activities.
      </p>
      <p>
      We agree that should the physical or mental condition of our child/children change
      resulting in an increased risk of injury, harm or death, we will immediately withdraw
      our child/children from school.
      </p>
      <p>
      We agree that should anyone, including our child/children (including any representative
      or guardian) make a claim against TOCS (including any shareholder, subsidiary or affiliate,
      or any person acting in his/her capacity as an officer, director, employee, agent,
      contractor, or representative of TOCS) that the undersigned agree to fully indemnify,
      defend and hold TOCS (including its affiliates, officers, directors, shareholders,
      agents, employees and representatives) (“Released Parties”) completely harmless from any
      and all costs, expenses, attorney’s fees, suits, liabilities, damages or claim for damages,
      including but not limited to those arising out of any injury or death to any person or
      persons or damage to any property of any kind whatsoever and to whomsoever belonging,
      including TOCS, in any way relating to the Activities or the performance or exercise of
      any of the duties, obligations, powers or authorities herein or hereafter granted to TOCS
      and any Released Parties as defined herein.
      </p>
      <p>
      In consideration of the benefits we will receive from our child/children participating
      in Activities, we hereby agree that we (including any assignees, heirs, next of kin,
      guardians, and legal or personal representatives) will not make a claim against, sue, or
      attach the property of any subsidiary or affiliate, or any person acting in his/her capacity
      as an officer, director, employee, agent, contractor, or representative of TOCS for injury,
      death, damage, or loss caused in whole or in part by the negligence or other acts or omissions
      of the Released Parties as a result of my child’s/children’s participation in Activities.
      We hereby release and discharge the Released Parties from all actions, claims, or demands
      that we, our assignees, heirs, next of kin, guardians, and legal or personal representatives
      may have for injury, death, damage, or loss resulting in any way from our child’s/children’s
      participation in Activities, whether it results from the negligence, gross negligence,
      or reckless conduct of TOCS and/or any other Released Parties, or from any other cause.
      </p>
      <p>
      We understand and agree that if a claim, suit, or attachment is brought or sought against
      us as a result in any way of my child’s/children’s participation in Activities, that we
      shall not be entitled to any defense or indemnification by TOCS or any Released Parties
      in connection with such claim, suit, or attachment.
      </p>
      <hr />
      <p style={{ fontWeight: 'bold' }}>
      WE HAVE CAREFULLY READ THIS AGREEMENT AND FULLY UNDERSTAND ITS CONTENTS. WE ARE AWARE THAT
      THIS IS A CONSENT, RELEASE OF LIABILITY, ASSUMPTION OF RISK, INDEMNIFICATION, AND PROMISE
      NOT TO SUE OR MAKE A CLAIM, AND WE AGREE TO THIS OF OUR OWN FREE WILL.
      </p>
      <p style={{ fontWeight: 'bold' }}>
      By clicking on the "Agree" button below, I, xxx, agree to
      the legal terms outlined above.
      </p>
    </Page>
  )
}
