// Arcade Hub — Privacy Policy
import SEO from '../components/SEO.jsx'

export default function Privacy() {
  return (
    <div className="page container">
      <SEO title="Privacy Policy" path="privacy" />
      <h1 className="page-title">Privacy <span className="hl">Policy</span></h1>
      <p className="page-sub">Last updated: 13 November 2026 · Effective for all Arcade Hub visitors</p>

      <div className="prose">
        <h2>1. What we collect</h2>
        <ul>
          <li><strong>Account data</strong> — username (lowercase, zero-or-one underscore), email address, and a one-way app password digest. New or reset passwords use SHA-256; restored legacy accounts retain their SHA-1 digest until a successful password login upgrades it to SHA-256. Passwords travel over HTTPS to Firebase Auth and the trusted server for verification and digest synchronization; the server never stores plaintext passwords and we do not attempt to recover a password from a legacy hash.</li>
          <li><strong>Profile data</strong> — avatar color, bio, favorite game, friends list, online status and last-seen time. Signed-in players can view your public player card, including your username, avatar, bio, favorite game, friend count and public scorecard. Live presence and last-seen time are limited to mutual friends. Your email address is not shown on that card.</li>
          <li><strong>Gameplay data</strong> — best scores, play counts per ranked category, and leaderboard entries (your username and score are publicly visible). Pac-Man leaderboard entries display the mode and preset difficulty; custom, later-stage-start and revived runs are treated as practice rather than ranked entries.</li>
          <li><strong>Community data</strong> — friend requests, notifications, game invitations and private one-to-one messages with accepted friends. A direct message includes its text, sender, avatar color and timestamp and is readable only by the two members of that conversation. Removing a friend prevents new messages in the app but does not erase the existing conversation history; contact us to request data deletion.</li>
          <li><strong>Contact form data</strong> — name, email and message when you write to us (delivered by FormSubmit and copied to the admin inbox).</li>
          <li><strong>Technical and analytics data</strong> — standard hosting logs (such as IP address, browser and device details). Optional Google Analytics tags in the Google Tag Manager container load only after you accept analytics consent. If you decline or have not chosen, the container is not loaded. Google may then receive usage events and technical/app-instance information. You can change your choice below.</li>
        </ul>

        <h2>2. How we use it</h2>
        <ul>
          <li>To run your account, authenticate you, and keep your session secure.</li>
          <li>To maintain leaderboards, friendships, private friend messages, notifications and Fair Copies access.</li>
          <li>To protect the service and enforce account bans when necessary.</li>
          <li>To reply to contact messages.</li>
          <li>To keep the lights on with non-intrusive advertising (Google AdSense — see §6).</li>
        </ul>

        <h2>3. Fair Copies</h2>
        <p>Fair Copies is a member-only viewer over a Google Drive archive. The Google Drive API key embedded in the site is restricted by HTTP referrer. Your use of Fair Copies is subject to the same terms as the underlying documents. The feature is temporary and will be removed after April 2027.</p>

        <h2>4. Cookies &amp; local storage</h2>
        <p>Arcade Hub stores small items in your browser (localStorage) for theme, sound preferences, demo-mode data and session persistence. Firebase (Google) may set cookies for authentication. The analytics choice is saved locally; Google Tag Manager is not requested until you accept. We do not use advertising cookies of our own.</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.dispatchEvent(new Event('ah:cookie-settings'))}>
          Review cookie preferences
        </button>

        <h2>5. Your rights</h2>
        <p>You may request a copy, correction, or deletion of your account data at any time via the <a href="#/contact">contact page</a>. Operators can delete accounts and leaderboard entries; Firebase Authentication records may additionally be removed on request.</p>

        <h2>6. Advertising &amp; third parties</h2>
        <p>Google AdSense, as a third-party ad network, may use cookies or similar technologies to serve and measure ads on this site, including ads based on visits to this and/or other sites. You can control cookies through your browser settings; disabling them may show fewer relevant ads but will not block the arcade. Third parties include: Google AdSense (advertising, when enabled), Google Firebase (auth + database), Google Drive API (Fair Copies), FormSubmit (contact delivery), Render (multiplayer server + email links), and GitHub Pages (static hosting). Rewarded ads (ArcCoins), when enabled, are served by Google (H5 Games Ads) and/or the display network; watching is always optional and never required to play.</p>

        <h2>7. Children</h2>
        <p>Arcade Hub may be played by children but accounts should be created with a parent&apos;s or guardian&apos;s knowledge. We collect the minimum data necessary; leaderboard usernames are visible publicly.</p>

        <h2>8. Changes</h2>
        <p>We may update this policy; material changes will be announced in-app with a site-wide banner.</p>

        <h2>9. Contact</h2>
        <p>Privacy questions: <a href="mailto:anurag670singh@gmail.com">anurag670singh@gmail.com</a>.</p>
      </div>
    </div>
  )
}
